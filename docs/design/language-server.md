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
aburi serve [--stdio] [--base <ref>] [--concurrency <n>] [--no-cache] [--config <path>]
```

| Option | Meaning |
|---|---|
| `--stdio` | Speak the protocol on stdin and stdout. The server always does; the flag is accepted because clients pass it |
| `--base <ref>` | The revision the working tree is compared with. Default `HEAD`: what the uncommitted edits did. `main` or `origin/main` shows what the branch does, as its pull request's report will |
| `--concurrency <n>` | Parser workers each scan extracts on, as for `aburi diff` (cli-spec §14.2) |
| `--no-cache` | The scans neither read nor write the extraction cache (cli-spec §14.3) |
| `--config <path>` | The config file every scan reads (cli-spec §13) |

The global `--log-level` sets how much of the scans' log reaches stderr, which an editor shows as
the server's output. The workspace root is resolved from the working directory as for
`aburi scan`; an editor starts the server in the folder it opened.

stdout carries the protocol and nothing else. Everything else the process writes to stdout — a
plugin's `console.log` on any thread — goes to stderr instead, since one stray line between two
messages ends the session.

## 3. Scans

### 3.1 When

The server scans once the client says `initialized`, then each time the client says a document was
saved (`textDocument/didSave`) or that a watched file changed (`workspace/didChangeWatchedFiles`).
A client that can register for watched files dynamically is asked to watch every file (`**/*`), and
a change starts a scan unless it lies

- outside the workspace root,
- under a `node_modules` directory,
- in the directory the scans write their extraction cache under, or
- under `.git`, except `.git/HEAD`, `.git/packed-refs` and the refs under `.git/refs/`: a checkout,
  a commit or a fetch moves what the base or the head names.

One scan runs at a time. A trigger while one runs asks for exactly one more after it, however many
arrive. A request that comes before the first scan has ended is answered once it has.

The server reads saved files only: it opens no document (`textDocumentSync` asks for neither
`didOpen` nor `didChange`), and an unsaved edit is answered for when it is saved.

### 3.2 What

Each scan is `aburi diff <base>..HEAD` with the head read from the working tree (cli-spec §6.4): two
scans, the base's in a worktree, and the comparison between them. It reads the config afresh, so an
edit to `aburi.json` applies from the next scan.

Where there is nothing to compare — the workspace has no commit checked out, `--base` names no
commit, or the repository is shallow or sparse (cli-spec §6.4.1) — the scan is an `aburi scan` of
the working tree alone, and the client is told once, as an Info message, until the reason changes:
`Aburi compares nothing with HEAD: the workspace has no git commit checked out.` Without a
comparison there are no diagnostics and no "Since" section in a hover; everything else answers.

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
Error message: `Aburi's scan failed, so its answers are the last scan's: <why>`. The next trigger
scans again: the next save may be the fix.

A client that announced `window.workDoneProgress` is shown each scan as a progress, `Aburi:
scanning`, which ends with the number of Symbols the scan found, or with `failed`.

## 4. Answers

Positions are lines: the IR records where a Symbol starts and ends by line (columns only under
[LSP enrichment](./lsp-enrichment.md)), so every range the server sends covers whole lines, and a
request is answered for the line its position is on. The Symbol at a line is the innermost one
whose lines hold it: a method before its class; of two with as many lines, the one that starts
later.

A file outside the workspace root, or a URI that names no file, is answered with nothing.

### 4.1 Hover

`textDocument/hover` answers with the Markdown `aburi explain <id>` prints for the Symbol at the line
(cli-spec §7). Where the Symbol changed since the base, a `## Since <base>` section follows: the
words the report's callee notes use (`new function with network.http`, `logic and syntax changed`)
and the `diff` block of the Symbol's entry in `diff.md`. Last, the Slice the diff placed it in, and
up to ten of the other Symbols in it, with a count of the rest
([`slice-view.md`](./slice-view.md)).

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
`moved+changed` on an axis other than syntax — API, logic, members, Component, visibility or
confidence — a drop toggled, or unknown because one scan skipped its file. A reformat, a move
alone, and a logic change that renames alone account for are left out, as are removed Symbols,
which have no line to mark. Each is an Information, `source` `aburi`, its `code` the change's
status, and its message the Symbol's name and the words of §4.1, then the `diff` block's lines:

```
cancelOrder: new function with network.http
+ signature  (id: string): Promise<void> async
+ effect     network.http fetch  L12 [effects-fetch]
```

A file that had diagnostics and has none after a scan is published empty.

### 4.5 Paths

The server's root is the physical directory the scan reads. A client that opened the workspace
through a symbolic link names its files under the link: the server reads those URIs, and answers
in the client's spelling of the root, taken from the first workspace folder (or `rootUri`) that
reaches the root through a link, so that diagnostics land on the documents the client has open.

## 5. The session

The server answers `initialize` with its capabilities and `serverInfo` (`aburi`, the CLI's
version). `shutdown` waits for a running scan. The process exits on `exit`, or when the client
closes the connection, once a running scan has ended: `0` after `shutdown`, `1` without it, as the
protocol asks (cli-spec §8b.2). A scan's outcome ends nothing: a failure is told to the client
(§3.3), and the incidents a scan would warn of go to stderr.

## 6. Verifiable Properties

| ID | Input | Expectation |
|---|---|---|
| SV1 | A hover on a function that calls `fetch`, sent before the first scan ends | Answered once it ends, with its explanation naming `network.http`, and no "Since" section for a Symbol that did not change |
| SV2 | Code lenses of a file whose functions reach effects, one of them twice, and a dropped Symbol with one | `effects: <ids>` on each kept Symbol's first line, each id once and sorted; none on the dropped Symbol |
| SV3 | Incoming calls of a function another calls, outgoing calls of the caller, a caller calling twice | The caller with the line of its call; the callee with its URI; one entry per caller with both lines |
| SV4 | A hover in a file outside the workspace root, and on a URI that is not a file | `null` |
| SV5 | A function added and saved, then the file restored and reported changed as a watched file | A diagnostic on its first line, `added`, `cancelOrder: new function with network.http` then its `diff` lines; a hover with `## Since HEAD`, the diff block and its Slice; after the restore, the file's diagnostics empty |
| SV6 | Changes since the base of each kind | Diagnostics for an addition, an API change, a logic change, a drop toggled and an unknown; none for a reformat, a logic change renames alone account for, a move alone, or a removal; a file's ordered by line |
| SV7 | `--base HEAD~1` after a commit that added a function; `--base` naming no commit | The function's diagnostic and `## Since HEAD~1`; one Info message, `Aburi compares nothing with no-such-branch: Base ref …`, and hovers answered |
| SV8 | A workspace with no commit, scanned twice | One Info message, `Aburi compares nothing with HEAD: the workspace has no git commit checked out.`; hovers answered, no diagnostics |
| SV9 | `aburi.json` made unparseable, then saved | The scan's progress ends `failed`; one Error message, `Aburi's scan failed, so its answers are the last scan's: …`; hovers answered from the scan before |
| SV10 | A plugin that calls `process.exit(7)` on a file, then that file saved | The scan fails, saying the worker thread ended with exit code 7; hovers answered from the scan before |
| SV11 | A client that registers watched files dynamically | One registration, of `workspace/didChangeWatchedFiles` |
| SV12 | Watched-file changes to a source file, `aburi.json`, `.git/HEAD`, a ref under `.git/refs/`, `.git/packed-refs`, `.git/index`, `.git/FETCH_HEAD`, a linked worktree's `HEAD`, a dependency, a nested repository's `HEAD`, the extraction cache, a file outside the root | A scan for the first five; none for the rest |
| SV13 | A workspace reached through a symbolic link, with and without the link as the client's root | Its files read under either spelling; answers in the client's |
| SV14 | `exit` after `shutdown`; `exit` without it | Exit `0`; exit `1` |
| SV15 | `aburi serve` as a process, with a plugin that prints to stdout as it parses, on parser workers | Every message read as the protocol; the plugin's lines on stderr; diagnostics for the added file; exit `0` after `shutdown` and `exit` |
| SV16 | A hover on a changed Symbol in a Slice of 13 | Ten of the other twelve named, and `and 2 more` |
| SV17 | The Symbol at a class's line, a method's line, the line one method ends and the next starts on, a line past the last Symbol | The class; the method; the later method; nothing |

## 7. Design Decisions

### 7.1 Why the Language Server Protocol

The editors that would show these answers already speak it, and hover, code lens, call hierarchy and
diagnostics are what it calls the questions a developer asks of the code under the cursor. An MCP
server over a socket would answer an agent, which [`@aburi/mcp`](./mcp-server.md) already does.

### 7.2 Why a command of the CLI, not a package of its own

`@aburi/mcp` is a package of its own so that the CLI's install does not carry an SDK most installs
never use ([`mcp-server.md`](./mcp-server.md) §5.1). The protocol library this server needs is one
`@aburi/core` already depends on for LSP enrichment, so the command adds nothing to an install. And
an editor that starts `aburi serve` from the workspace runs the CLI the workspace installed, which is
the one that can load the plugins `aburi.json` names.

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

### 7.5 Why Information diagnostics

A change is not a fault. A Warning or an Error would put the editor's problem count, and a
pre-commit check that reads it, against the very edit being made. An Information marks the line
and leaves the judgement to the reader, as the report does.
