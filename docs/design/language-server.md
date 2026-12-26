# Language Server

The contract of `aburi serve`: a [Language Server Protocol](https://microsoft.github.io/language-server-protocol/)
server that shows, in the editor a change is being made in, what Aburi would say of it in review —
the effects each function reaches, who calls it, and what the change since a base revision did.

See: [`cli-spec.md`](./cli-spec.md) §6 (`aburi diff`), §7 (`aburi explain`), §8b (`aburi serve`),
§14 (concurrency and the extraction cache); [`slice-view.md`](./slice-view.md) (the Slices a hover names);
[`mcp-server.md`](./mcp-server.md) (the same facts, for an agent)
Implementation: [`packages/cli/src/serve`](https://github.com/aburi-dev/Aburi/tree/main/packages/cli/src/serve)

---

## 1. Purpose

The report of a pull request arrives after the code is written. The server puts the same facts
beside the code while it is written: a hover over a function says what `aburi explain` says of it
and what changed in it, a lens above it names the effects it reaches, the call hierarchy walks
Aburi's call graph, and a diagnostic marks each Symbol the uncommitted change did more than
reformat.

It answers from scans, as every other command does, and adds nothing to the IR. It never edits a
file and offers no code action: the facts are Aburi's, and what to do with them is the developer's.

## 2. Running it

```
aburi serve [--stdio] [--base <ref>] [--concurrency <n>] [--no-cache] [--lsp|--no-lsp]
            [--config <path>]
```

| Option | Meaning |
|---|---|
| `--stdio` | Speak the protocol on stdin and stdout. The server always does; the flag is accepted because clients pass it |
| `--base <ref>` | The revision the working tree is compared with. Default `HEAD`: what the uncommitted edits did. `main` or `origin/main` shows what the branch does, as its pull request's report will |
| `--concurrency <n>` | Parser workers each scan extracts on, as for `aburi diff` (cli-spec §14.2) |
| `--no-cache` | The scans neither read nor write the extraction cache (cli-spec §14.3), and neither a base scan nor a language server's answers are kept (§3.2) |
| `--lsp` / `--no-lsp` | Override `lsp.enabled` in every scan, as for `aburi scan` (cli-spec §5.2) |
| `--config <path>` | The config file every scan reads (cli-spec §13) |

The global `--log-level` sets how much of the scans' log reaches stderr, which an editor shows as
the server's output. The workspace root is resolved from the working directory as for
`aburi scan`; an editor starts the server in the folder it opened.

stdout carries the protocol and nothing else. Everything else the process writes to stdout — a
plugin's `console.log` on any thread — goes to stderr instead, since one stray line between two
messages ends the session.

## 3. Scans

### 3.1 When

The server scans once the client says `initialized`, then after the files the client says were
saved (`textDocument/didSave`) or changed (`workspace/didChangeWatchedFiles`). Both are gathered
into batches, as `aburi watch` gathers its changes (cli-spec §5a): a batch closes 200 ms after its
first file, so the save and the watched-file change some clients send for one edit are one scan. A
batch starts a scan when any file in it

- moves a ref: the workspace's own `HEAD` and the refs under its `refs/`, and the `packed-refs` and
  refs its worktrees share, where a checkout, a commit or a fetch moves what the base or the head
  names. In a linked worktree these are in the main repository's git directory, outside the root;
- is the config file the scans read, wherever it lies; or
- lies below the workspace root, and the scan's walk would read it: not under a `node_modules`
  directory, a `.git` or a nested checkout, not matched by a `.gitignore` (unless
  `respectGitignore` is off) or by `ignore`, and not one of the files the scans write, such as the
  extraction cache under the output directory, an output directory of `.` included.

Each batch reads the config, the `.gitignore` files and the output directory afresh, as the next
scan would. Any other file in a git directory starts no scan: the index, `FETCH_HEAD`, the logs, or
another worktree's `HEAD`.

A client that can register for watched files dynamically is asked to watch every file (`**/*`).
One that also takes a pattern relative to a directory outside its workspace
(`relativePatternSupport`) is asked to watch the files that move a ref in each git directory outside
the root: those of a linked worktree, or of a repository the workspace is a subdirectory of. With
any other client a commit there is seen at the next save.

One scan runs at a time. The changes reported while one runs are the next batch, so however many
arrive they ask for one more scan. A request that comes before the first scan has ended is answered
once it has.

The server reads saved files only: it opens no document (`textDocumentSync` asks for neither
`didOpen` nor `didChange`), and an unsaved edit is answered for when it is saved.

### 3.2 What

Each scan is `aburi diff <base>..HEAD` with the head read from the working tree (cli-spec §6.4): two
scans, the base's in a worktree, and the comparison between them, matched by name and signature at
the config's `diff.nameSignatureThreshold` as `aburi diff` matches. It reads the config afresh, so
an edit to `aburi.json` applies from the next scan.

The base's scan is kept for the scans after it, and read in place of checking the base out and
scanning it again while nothing it read has changed: the commit the base names, the config (as it
reads, and the file it is read from), the submodules the working tree's index leaves out, and the
code that extracts — this CLI and each plugin module with what it imports, as the extraction cache
names it (cli-spec §14.3). The working tree's scan names the code it ran; where that differs from
the kept scan's, the base is checked out and scanned again before the two are compared, and so it is
where the kept scan lost a language server that now answers the working tree's. A save
therefore scans the working tree alone, from the extraction cache. The lines of source a hover shows
of an edit (§4.1) are then read out of the base's commit, each file once. With `--no-cache` nothing names
the code, so nothing is kept and each scan reads both sides.

While `lsp.enabled` is on, what a language server answered about each file is kept for the scans
after it too ([`lsp-enrichment.md`](./lsp-enrichment.md) §4.5). A scan starts the server only where a
file is left to ask about, and asks about no other: the file saved, and the files whose types rest
on it. A commit that moves the base asks nothing, since what the base now holds is what the working
tree held. The first scan asks about every file of both sides.

Where there is nothing to compare, the scan is an `aburi scan` of the working tree alone, and the
client is told once, as an Info message, until the reason changes:
`Aburi compares nothing with HEAD: <why>.` The reasons are

- `the workspace is not in a git repository`;
- `the workspace has no git commit checked out`, for a repository whose `HEAD` names no commit;
- `git cannot read the workspace's repository: <what git said>`, for any other failure of git to
  read the commit checked out, such as a `.git/config` that does not parse or a repository git
  will not open for its owner (`safe.directory`), whose message says the fix;
- `git cannot be run: it is not installed, or not on PATH`; and
- a `--base` that names no commit, or a repository that is shallow or sparse (cli-spec §6.4.1), in
  the words `aburi diff` refuses it with.

Without a comparison there are no diagnostics and no "Since" section in a hover; everything else
answers.

Every scan runs on worker threads it starts, both sides of a diff included, so the server's own
thread never loads a plugin. A plugin's module state lasts one scan, a plugin rebuilt since the last
scan is loaded afresh, and a plugin that calls `process.exit()` ends its thread, not the server.

The scans share the extraction cache under the configured output directory
(`.aburi/cache/extraction` unless `output.dir` says otherwise), as `aburi scan` and `aburi diff`
in that workspace do, so a scan after an edit extracts only the files the edit reaches. They write
nothing else in the workspace: a scan with nothing to compare writes its IR in a temporary
directory of the server's own, removed when the session ends.

### 3.3 When a scan fails

A scan that fails leaves the answers of the last scan that completed, and tells the client as an
Error message: `Aburi's scan failed, so its answers are the last scan's: <why>`. Before any scan
has completed there are no answers to leave, and the message says so: `Aburi's scan failed, and no
scan has completed, so it has no answers yet: <why>`. A failure the client was last told of is not
told again: a scan that fails with the same message says nothing new, and one that completes lets
the next failure be told. Each failure is logged on stderr at the `error` level all the same. The
next trigger scans again: the next save may be the fix.

A client that announced `window.workDoneProgress` is shown each scan as a progress, `Aburi:
scanning`, which ends with the number of Symbols the scan found, or with `failed`. The scan does
not wait for the client to grant the progress token: the progress begins once it is granted, and
ends then if the scan already has. A client that never grants one sees no progress, and nothing
else changes.

The server's own lines on stderr — each scan's `info: serve: scanned <n> Symbols`, a refused
watcher registration — go through the level `--log-level` sets, `warn` by default.

## 4. Answers

The IR records where a Symbol starts and ends by line, and by column only under
[LSP enrichment](./lsp-enrichment.md), so every range the server sends covers whole lines, and a
request is answered for the innermost Symbol whose lines hold its position: a method before its
class; of two with as many lines, the one that starts later. The line cannot tell apart the Symbols
that start or end on it: a class written on one line and its members, or a method that ends where
the next starts. Of those, where the IR records their columns, the nearest to the position answers,
a caret right after a Symbol's last character being at the Symbol, and of two as near, the inner.
Without columns, a line that holds a class whole answers with a member rather than the class, the
first in the IR's order, since the line cannot say which.

A file outside the workspace root, or a URI that names no file, is answered with nothing.

### 4.1 Hover

`textDocument/hover` answers with the Markdown `aburi explain <id>` prints for the Symbol at the line
(cli-spec §7). Where the Symbol changed since the base, a `## Since <base>` section follows: the
words the report's callee notes use (`new function with network.http`, `logic and syntax changed`)
and the `diff` block of the Symbol's entry in `diff.md`, its lines of source included. Last, the Slice the diff placed it in,
headed as the report's Slice View heads it, by the routes and handlers it holds or is reached from,
or else the members its trees start from, and never by its id ([`slice-view.md`](./slice-view.md)
§12): `` **Slice** `POST /invoices/:id/refund` (3 symbols), with `refund`, `charge` ``, naming up to
ten of the other Symbols in it, with a count of the rest. A Slice the Slice View heads with none,
because the report lists its members elsewhere alone, is `**Slice** of <n> symbols`; a Slice of the
Symbol alone is `**Slice**: this Symbol alone`.

### 4.2 Code lens

`textDocument/codeLens` puts a lens on the first line of each kept Symbol that reaches an effect,
naming its effect ids once each, sorted: `effects: db.write, network.http`. A lens carries no
command, and a client that supports `workspace/codeLens/refresh` is asked to refresh after each
scan.

### 4.3 Call hierarchy

`textDocument/prepareCallHierarchy` answers with the Symbol at the line. `callHierarchy/incomingCalls`
lists each Symbol whose calls resolve to it, once, with each line it calls from;
`callHierarchy/outgoingCalls` lists each Symbol its own calls resolve to, in the order it first
calls them ([`call-resolution.md`](./call-resolution.md)). An unresolved call has no target and is
not listed. An item from an earlier scan is answered from the current one, or with nothing once
its Symbol is gone.

### 4.4 Diagnostics

After each scan the server publishes, for each file, a diagnostic on the first line of each Symbol
the working tree holds whose change since the base is one a reviewer reads: added, `changed` or
`moved+changed` on an axis other than syntax — API, the routes it serves, logic, members, Component,
visibility or confidence — moved into another Component, a drop toggled, or unknown because one
scan skipped its file. A reformat, a move within a Component, and a logic change that renames alone account for are
left out, as are removed Symbols, which have no line to mark. Each is an Information, `source`
`aburi`, its `code` the change's status, and its message the Symbol's name and the words of §4.1, then the `diff` block's lines:

```
cancelOrder: new function with network.http
+ signature  (id: string): Promise<void> async
+ effect     network.http fetch → HTTP DELETE /orders/*  L12 [effects-fetch]
```

A file that had diagnostics and has none after a scan is published empty.

### 4.5 Paths

The server's root is the physical directory the scan reads. A client that opened the workspace
through a symbolic link names its files under the link: the server reads those URIs, and answers
in the client's spelling of the root, taken from the first workspace folder (or `rootUri`) that
reaches the root through a link, so that diagnostics land on the documents the client has open.

An IR path is composed (NFC, [`ir-schema.md`](./ir-schema.md) §1.2), and the disk may hold the
file's name decomposed. The server names such a file as the client last named a document of it, in a
request or a save, while the disk still finds the file by that name, and otherwise by its name on
disk. A watched change names the file as the watcher spells it, which may be no document the client
has open. A name is taken when the message arrives, so a request that waits for the first scan
already names the file its diagnostics go to, and when a document gives a file another name, the
file's diagnostics move to it: the old URI is published empty and the new one with them.

## 5. The session

The server answers `initialize` with its capabilities and `serverInfo` (`aburi`, the CLI's
version). It reads the client's folders from `workspaceFolders` and `rootUri`, either of which a
client may leave out. Messages out of turn are answered as the protocol asks: before `initialize` a
request is refused with `ServerNotInitialized` (`-32002`) and a notification other than `exit`
dropped; a second `initialize`, and any request after `shutdown`, is refused with `InvalidRequest`.
A request the server does not serve is refused with `MethodNotFound`.

`shutdown` waits for a running scan, and no scan starts after it. The process exits on `exit`, or
when the client closes the connection: a running scan is stopped, the language servers it started
are shut down, or killed where they do not heed that ([`lsp-enrichment.md`](./lsp-enrichment.md)
§6.3), its threads ended before its worktree and temporary directories are removed, and what it ends
with is sent to no one; then the server's own temporary directory is removed. The exit code is `0`
after `shutdown`, `1` without it, as the protocol asks (cli-spec §8b.2). A scan's outcome ends
nothing: a failure is told to the client (§3.3), and the incidents a scan would warn of go to
stderr. A message the client can no longer take is dropped, and changes nothing the server does
next.

## 6. Verifiable Properties

| ID | Input | Expectation |
|---|---|---|
| SV1 | A hover on a function that calls `fetch`, sent before the first scan ends | Answered once it ends, with its explanation naming `network.http`, and no "Since" section for a Symbol that did not change |
| SV2 | Code lenses of a file whose functions reach effects, one of them twice, and a dropped Symbol with one | `effects: <ids>` on each kept Symbol's first line, each id once and sorted; none on the dropped Symbol |
| SV3 | Incoming calls of a function another calls, outgoing calls of the caller, a caller calling twice | The caller with the line of its call; the callee with its URI; one entry per caller with both lines |
| SV4 | A hover in a file outside the workspace root, and on a URI that is not a file | `null` |
| SV5 | A function added and saved, then the file restored and reported changed as a watched file | A diagnostic on its first line, `added`, `cancelOrder: new function with network.http` then its `diff` lines; a hover with `## Since HEAD`, the diff block and `**Slice**: this Symbol alone`; after the restore, the file's diagnostics empty |
| SV6 | Changes since the base of each kind | Diagnostics for an addition, an API change, a logic change, a move into another Component, a drop toggled and an unknown; none for a reformat, a logic change renames alone account for, a move within a Component, or a removal; a file's ordered by line |
| SV7 | `--base HEAD~1` after a commit that added a function; `--base` naming no commit | The function's diagnostic and `## Since HEAD~1`; one Info message, `Aburi compares nothing with no-such-branch: Base ref …`, and hovers answered |
| SV8 | A workspace in no repository, and one in a repository with no commit, each scanned twice; a repository whose `.git/config` does not parse | One Info message each, `Aburi compares nothing with HEAD: the workspace is not in a git repository.` and `… the workspace has no git commit checked out.`; hovers answered, no diagnostics; `git cannot read the workspace's repository: fatal: bad config line <n> in file .git/config` |
| SV9 | `aburi.json` made unparseable, then saved | The scan's progress ends `failed`; one Error message, `Aburi's scan failed, so its answers are the last scan's: …`; hovers answered from the scan before |
| SV10 | A plugin that calls `process.exit(7)` on a file, then that file saved | The scan fails, saying the worker thread ended with exit code 7; hovers answered from the scan before |
| SV11 | A client that registers watched files dynamically, for a workspace in a subdirectory of its repository, with and without `relativePatternSupport` | One registration, of `workspace/didChangeWatchedFiles`: `**/*`, and `{HEAD,packed-refs,refs/**}` under the repository's git directory; `**/*` alone |
| SV12 | Changes to a source file, `aburi.json`, `.git/HEAD`, a ref under `.git/refs/`, `.git/packed-refs`, a remote-tracking ref, `.git/index`, `.git/FETCH_HEAD`, a ref's log, another worktree's `HEAD`, a dependency, a nested repository's `HEAD`, a gitignored build output, the extraction cache, a file outside the root; under `ignore` and `output.dir: "."`, an ignored file, the extraction cache and a source file; a file the `.gitignore` names once edited | A scan for the first six; none for the rest; none, none and a scan; none |
| SV13 | A workspace reached through a symbolic link, with and without the link as the client's root | Its files read under either spelling; answers in the client's |
| SV14 | `exit` after `shutdown`; `exit` without it | Exit `0`; exit `1` |
| SV15 | `aburi serve` as a process, with a plugin that prints to stdout as it parses, on parser workers | Every message read as the protocol; the plugin's lines on stderr; diagnostics for the added file; exit `0` after `shutdown` and `exit` |
| SV16 | A hover on a changed Symbol in a Slice of 13 | Ten of the other twelve named, and `and 2 more` |
| SV17 | The Symbol at a class's line, a method's line, the line one method ends and the next starts on, a line past the last Symbol | The class; the method; the later method; nothing |
| SV17a | The Symbol inside each of two methods of a class written on one line, and at the class's name, with the IR's columns and without | Each method, and the class; the first method in the IR's order every time |
| SV17b | A class over several lines, with the IR's columns: the caret right after a method's last brace and in the indentation before one, at each of two methods where one ends on the line the other starts on, and at the class's name on a line where a method starts | The method; the method the caret is nearest to; the class |
| SV18 | A hover on a Symbol in a Slice that holds an Express route | `` **Slice** `POST /refunds` (2 symbols), with `app__post__d0` ``, the heading the report gives it |
| SV19 | A linked worktree's own `HEAD`, a branch it shares with the main repository, the main repository's `HEAD`; a workspace with no repository yet, then its `.git/HEAD` and `.git/index` | A scan; a scan; none; a scan; none |
| SV20 | Five saves during a scan; a save and a watched-file change of one file together | One more scan; one scan |
| SV21 | Scans after an edit to the working tree, to `aburi.json`, to a plugin module, and after a commit; two scans under `--no-cache` | The base checked out once for the first scan and the edit, then again for each of the others; checked out for each scan |
| SV21a | The first scan after an edit, and a scan after an edit to a second file, whose name git and the disk hold decomposed | Each edited Symbol's change holds its `- source` and `+ source` lines, and the base is checked out once |
| SV22 | A first scan that fails; the same failure again; a scan that completes; the same failure again | `… and no scan has completed, so it has no answers yet: <why>` and hovers answered with nothing; no message; answers; `… so its answers are the last scan's: <why>` |
| SV23 | The client closes the connection while idle; while a scan runs; while a scan that does not stop runs, which then completes; a client that never grants a progress token, or grants it after the scan ended | Exit `1` and the scanner closed each time, the running scan stopped and nothing logged as an error; the scan runs and is answered from, then exit `1`; the progress begins and ends |
| SV24 | `shutdown` while a scan runs, with a save after it | Answered once the scan ends; no further scan |
| SV25 | `initialize` without `rootUri` | Answered with the capabilities, and the first scan starts |
| SV26 | `aburi.json` listing an effects plugin that does not resolve, both sides reading it | The scan fails with `Failed to import plugin "<name>" …`, no revision named |
| SV27 | A config with `diff.nameSignatureThreshold: 0.5` | The diff records `matching.nameSignatureThreshold` `0.5`, as `aburi diff`'s does |
| SV28 | The default `--log-level`, and `--log-level info` | No `serve: scanned` line on stderr; `info: serve: scanned <n> Symbols` |
| SV29 | With a language server that logs what it is asked: a first scan; a scan with no edit; a save of a file nothing imports; a save of one another file extends a class of; a commit; `--no-cache`; `--no-lsp` | Two servers, each asked about every file; none started; one, asked about the file; one, asked about the two; none, the base checked out and scanned again; every file of both sides on each scan; none on any |
| SV30 | `src/café.ts` stored decomposed: its diagnostics and call hierarchy items; the same after the file is renamed to the composed name; with both files on disk, each named by a document of the client's in turn, during the first scan and after it | Its URI on disk; the diagnostics of the old URI cleared and published under the new; the name the client last used, the diagnostics published under it once or moved to it |
| SV31 | A hover, `shutdown`, an unknown request, `initialized` and a save before `initialize`; a second `initialize` and `initialized`; a hover, `initialize` and `shutdown` after `shutdown`; an unknown request between them | `ServerNotInitialized` for each request, and no scan until the `initialized` that follows `initialize`; `InvalidRequest` and no further scan; `InvalidRequest` each time, then exit `0`; `MethodNotFound` |
| SV32 | `exit` while a scan waits for a language server that does not answer, and for one that outlives its stdin | The server was sent `shutdown` and `exit`, or was killed, before the process exits; none left running |
| SV33 | A session that ends after a scan whose thread a plugin ended with `process.exit()` while a language server ran | Nothing of that scan holds the process open |

## 7. Design Decisions

### 7.1 Why the Language Server Protocol

The editors that would show these answers already speak it, and hover, code lens, call hierarchy and
diagnostics are what it calls the questions a developer asks of the code under the cursor. An MCP
server over a socket would answer an agent, which [`@aburi/mcp`](./mcp-server.md) already does.

### 7.2 Why a command of the CLI, not a package of its own

`@aburi/mcp` is a package of its own so that the CLI's install does not carry an SDK most installs
never use ([`mcp-server.md`](./mcp-server.md) §5.1). The protocol library this server needs is one
`@aburi/core` already depends on for LSP enrichment, so the command adds nothing to an install. And
an editor that starts `aburi serve` from the workspace runs the CLI the workspace installed, whose
version is the one its CI runs, so the two answer alike ([`mcp-server.md`](./mcp-server.md) §5.4).

### 7.3 Why worker threads, not a process per scan

An editor scans on every save. `@aburi/mcp` runs the CLI as a process per call to keep a plugin's
`console.log`, `process.exit()` and module state away from the server
([`mcp-server.md`](./mcp-server.md) §5.2). A thread per scan does all three here: stdout is reserved
for the protocol, `process.exit()` ends the thread, and the thread's module state goes with it. It
does so without paying a process start per save, and the server's own thread stays the one that
owns the git worktree of a diff, so a signal that ends the server still removes it.

### 7.4 Why HEAD by default

What the uncommitted edits did is the question a developer has while editing: the commit about to
be made is the next thing a reviewer will read. A branch's whole change is the pull request's
report, and `--base` asks for it where that is the question instead.

### 7.5 Why keep the base's scan

An editor scans on every save, and the base rarely moves between two saves while the working tree
always does. Scanning both sides each time spends a checkout and a full scan of the base on a save
that changed nothing it reads: on a repository of fourteen thousand Symbols, a save answered in
about twice the time of the working tree's scan alone. The key is everything the base's IR depends
on that can move without its commit moving — the config and the code that extracts — so a kept
scan is never read where a fresh one would differ. The code is named by the working tree's own
scan, on its own thread, so the server's thread still loads no plugin to tell.

### 7.6 Why keep a language server's answers, not the server

A server left running would save its start, and would still have to be asked about every file: the
scan after a save builds its Symbols afresh, and only the answers say what the others resolve to.
With the answers kept, most saves need no server at all, and one that does reads the project as it
stands on disk, with no state of the session to have gone wrong.

### 7.7 Why Information diagnostics

A change is not a fault. A Warning or an Error would put the editor's problem count, and a
pre-commit check that reads it, against the very edit being made. An Information marks the line
and leaves the judgement to the reader, as the report does.
