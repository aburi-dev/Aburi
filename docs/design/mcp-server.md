# MCP Server

The contract of `@aburi/mcp`: a [Model Context Protocol](https://modelcontextprotocol.io) server that
answers an AI coding agent's questions about a workspace — what a change did, what a component
exposes and which effects it reaches, what one Symbol is — from the runs of the `aburi` CLI it
makes.

See: [`cli-spec.md`](./cli-spec.md) §5 (`aburi scan`), §6 (`aburi diff`), §7 (`aburi explain`),
§9 (exit codes); [`slice-view.md`](./slice-view.md) (the clusters `diff` can narrow to)
Implementation: [`packages/mcp`](https://github.com/aburi-dev/Aburi/tree/main/packages/mcp)

---

## 1. Purpose

Without the server an agent that wants Aburi's facts runs the CLI, finds the output directory, and
parses the IR or the Markdown itself. The server puts those facts behind tools an agent can call by
name with typed arguments, so that the agent asks "what did this branch change" and gets the report
a reviewer would read.

It changes nothing about what Aburi is. The server holds no model and calls none: it returns what
the CLI computed, and the reading belongs to the agent. Nothing is added to the IR for it either —
no free-text field written for a model — since every byte of the IR is a fact the scan can
reproduce.

## 2. Running it

```
aburi-mcp [--cwd <path>] [--config <path>]
```

The server speaks MCP over stdio: requests on stdin, answers on stdout, one JSON-RPC message per
line. It serves the workspace of the directory it is started in, or of `--cwd`; `--config` is
passed to every run it makes, as `--config` is to the CLI ([`cli-spec.md`](./cli-spec.md) §13), and
a relative one resolves against `--cwd` as the CLI's does: the MCP client, not the user, chooses the
directory the server is started in.
`--help` and `--version` print and exit `0`; any other argument exits `2` with the reason on
stderr. A `--cwd` that is missing, not a directory, or cannot be read or entered makes `aburi-mcp`
exit `2` at startup too, since no run could start there, and one the filesystem fails to answer
for (`EIO`) exits `1` without the usage. It is the CLI's own `--cwd` check. A directory that becomes one of those while the
server runs fails each call that starts a run, naming the directory and what is wrong with it.

The server exits `0` once stdin closes: the calls then in flight are cancelled (MC-3), and it ends
when their runs have, removing its directory (MC-4). `SIGINT` or `SIGTERM` closes the connection,
waits for the runs to end and removes the directory, then ends the process on that signal; a
second one ends it at once, the directory removed but the runs not waited for. Windows has no such
signal for one process to send another: one ended from outside, Ctrl-C aside, ends at once, and its
directory stays in the system's temporary directory.

An agent is configured with the command, for instance:

```json
{ "mcpServers": { "aburi": { "command": "npx", "args": ["-y", "@aburi/mcp"] } } }
```

Rule MC-1: **every answer comes from runs of the `aburi` CLI**, each in a process of its own,
started in the directory the server serves with the server's environment. A call naming a scan
reads what that scan's run wrote and makes no run of its own; `explain` naming none makes two, the
scan and then `aburi explain`. What a call answers is what its runs wrote: their stdout, their
stderr, their exit codes and the files they wrote. A plugin that writes to stdout, calls
`process.exit()` or leaks memory does so in that process, so it neither corrupts the protocol nor
outlives the call, and an answer is the CLI's own by construction, not a second rendering of the
same IR that could drift from it.

Rule MC-2: the CLI a run starts is **the workspace's own** `@aburi/cli`, the one Node resolves
from the directory the server serves upward, at the time of the run. Only where none resolves does
the server run the `@aburi/cli` it was installed with; one that is there but does not load fails
the call instead, naming the path and what is wrong with it. The resolution walks `node_modules`
upward from that directory on every run (`module.findPackageJSON`, which neither caches nor applies
`exports`), and follows a link to the directory behind it: a CLI removed since the last run gives
way to the server's own, and one relinked to another directory runs from that directory. The
first `node_modules/@aburi/cli` on that walk is the workspace's CLI whatever it holds: a directory
with no `package.json`, a `package.json` that does not parse or cannot be read, one whose `bin`
names a file that is not there, a file, a link to a directory that is gone, or an entry that cannot
be read fails the call, where Node would pass over the last three. A missing bin is the state of a
monorepo that has not built its CLI, so that failure says what a bin is: build output. A Yarn PnP project has no `node_modules` to walk: where a PnP runtime covers
the directory (`module.findPnpApi`), the server asks it for the package's directory on every run
(`resolveToUnqualified`), and a package its map lacks is one that does not resolve. So a server
fetched by `npx` answers about the workspace as the `aburi scan` the workspace pinned would.
Either CLI imports a plugin `aburi.json` names by package from the workspace's `node_modules`
first ([`config.md`](./config.md) §5.2), so the CLI of the server's own loads the plugins the
workspace installed too.
Each run in the structured result names the bin it started.

Rule MC-3: calls are run **one at a time**, in the order they arrive. A run sizes its work as the
only one on the machine, `aburi diff` running its two scans at once
([`cli-spec.md`](./cli-spec.md) §14.1), and the scans' ids follow the order of the calls. A call
the client cancels ends its run with `SIGTERM`, and with `SIGKILL` if it is still running five
seconds later, since a plugin can hold `SIGTERM`. On POSIX `SIGTERM` lets an interrupted
`aburi diff` remove what it was building ([`cli-spec.md`](./cli-spec.md) §6.4 step 8); on
Windows the process is ended at once, as after `SIGKILL` anywhere, and the server removes what the
run left (MC-4). The next call starts only once that run has exited and that is done.

Rule MC-4: the server writes **only in a directory of its own** under the system's temporary
directory, never in the workspace: no `.aburi/`, no `aburi.ir.json` an `aburi explain` would later
read. Each run is given a directory inside it as its system temp dir (`TMPDIR`, `TEMP` and `TMP`),
so the base worktree of an `aburi diff` is made there too. When the run ends, whatever it left
there is removed, a worktree unregistered from the repository first. The server's directory is
removed when the connection closes, and with it every scan the server holds; a scan that wrote no
answer is removed at once, and one past the ten the server keeps when the next is made (MC-6). What the server cannot remove is reported on its stderr, and never
replaces the answer.

The runs share one extraction cache ([`performance.md`](./performance.md) §12a), `cache/` in the
server's directory: each run's output directory is made with `cache` a link to it (a junction on
Windows), so a `scan`, or a `diff` that scans, takes every file an earlier run extracted and the
workspace has not changed since. A run whose link cannot be made keeps a cache of its own in its
output directory, as the CLI does, and the server says so on its stderr the first time. The server
makes `cache/` again for the next run when something else removed it, a temporary-files cleaner
during a long session among them. The cache goes with the server's directory.

## 3. Tools

| Tool | Input | Runs | Answers with |
|---|---|---|---|
| `scan` | — | `aburi scan --output-dir <a directory of its own> --format both` | The run's stdout (the census lines, §5.5 of cli-spec), the id of the scan, and its Components' ids |
| `workspace` | `scan`? | A `scan`, when no `scan` is named | That scan's `workspace.md` |
| `component` | `id`, `scan`? | Likewise | That scan's `components/<id>.md`: the Component's public API, its Symbols and the effects they reach |
| `explain` | `target`, `scan`?, `maxBytes`? | Likewise, then `aburi explain <target> --ir <that scan's IR> --max-bytes <maxBytes, 65536 unless given>`; a workspace CLI that refuses `--max-bytes` (`unknown option`, exit `2`) is run again without it | The run's stdout: the Markdown of the Symbol, of the file's Symbols or of every Symbol a glob `target` matches, capped as [`cli-spec.md`](./cli-spec.md) §7.3 says, or the candidates an ambiguous `target` matches |
| `diff` | `refspec`, or `base` and `head`; `baseConfig`?, `format`?, `failOn`?, `failOnScope`?, `maxBytes`?, `symbol`? | `aburi diff` with them and `--output-dir <a directory of its own> --format both` | `diff.md`, or `diff.json` under `format: "json"`, or the Slice holding `symbol` |

- Every scan and diff run asks for both formats, since a scan's IR answers `explain` and `diff`
  and its pages answer `workspace` and `component`: a config whose `output.format` leaves one out
  ([`config.md`](./config.md) §9) would otherwise leave a later call without its answer. `explain`
  reads the IR it is given and writes nothing, so it needs no format. Of the rest of the config's
  `output`, `compact`, `mermaid` and `emoji` still apply, so the pages are drawn as the project
  draws them; `output.dir` does not, since every run is given a directory of the server's own.
- `scan` names a scan an earlier call made, `scan-1` and so on in the order they were made, so
  that several questions are asked of one scan. Without it, `workspace`, `component` and `explain`
  scan first and answer from that scan, whose id their answer carries for the next call. A scan is
  never reused unasked: an agent edits the tree between calls, and a stale answer would read as a
  fresh one.
- `refspec` is `<base>..<head>` as `aburi diff` takes it, or `<base>...<head>` to compare the
  head with the merge base of the two ([`cli-spec.md`](./cli-spec.md) §6.3). The head is scanned
  from the working tree, so `HEAD..HEAD` is what the uncommitted edits did.
- `base` and `head` are each a scan's id or the path of an IR file, so `diff` with `base: "scan-1"`
  and `head: "scan-2"` is what changed between two scans of the tree, committed or not. A scan's
  files are kept in a directory named after its id, so the report's title, which names the two IR
  files, and the run's arguments show the ids the call passed.
- `baseConfig` is `--base-config` ([`cli-spec.md`](./cli-spec.md) §6.2): with a `refspec`, `base`
  scans the base with its own copy of the config the head reads, or a path names a config file.
  The diff then names each side's config. With `base` and `head` the run refuses it, as
  `aburi diff` refuses the flag for IR files.
- `failOn` is a list of `--fail-on` values ([`cli-spec.md`](./cli-spec.md) §6.7), `failOnScope` is
  `--fail-on-scope` (`all`, `non-test`, `exported` or `non-test,exported`). Without them the run is
  held to the config's gate, as the pull request's check is ([`cli-spec.md`](./cli-spec.md) §6.7.1),
  so an agent reads the clause its edit would trip. `maxBytes` is `--max-bytes`, capping `diff.md`. The uncapped
  `diff.full.md` a capped report points to is not returned, since the server removes the run's
  output: the call without `maxBytes`, or with `format: "json"`, has every change.
- `target` and `refspec` follow `--` on the command line, so a value that reads as an option is
  still the target or the refspec.
- `symbol` is a Symbol id. The answer is then JSON: the Slice whose members hold it
  ([`slice-view.md`](./slice-view.md)) and the change of each member, from `diff.json`.

Every answer carries, beside its text, a structured result with each run's bin, arguments, exit
code and stderr, and the `scan` it read when there is one, failures included: a run that cannot
start, whether its directory or the workspace's CLI is at fault, fails its call with the reason
and the runs made before it. The output schemas of `scan`, `workspace`, `component` and `explain`
mark `scan` optional, and `scan`'s marks `components` optional too, since a failure has them only
when it got that far, so every result the server sends conforms to the schema it declared. A
failure's `answer` is empty, and its first text block says why. The stderr is the
second text block of the answer when it is not empty, headed
`aburi <command> wrote on stderr (exit <code>):`, since what a scan warns about — a file it
withdrew, a value it could not classify — qualifies the answer. Each run is started with
`FORCE_COLOR=0`, so that stderr holds no colour whatever the server's environment says: the client
gets it as text.

Rule MC-5: a call **fails** (`isError`) when its run gave no answer: a `scan` or a `diff` that
ended on a signal or with a code other than `0` and `3`, or wrote no IR, `diff.json`, `diff.md` or
page, or one that does not parse; an `explain` that ended on a signal or printed nothing. A scan
the client cancelled gives no answer either, even with its IR written, and no scan it wrote is
named. The text's first line says how the run ended and what it lacks, the rest is the run's stderr,
which says why, and the exit code is the CLI's (§9 of cli-spec). A run that answered and also
exited non-zero answers: a scan that withdrew a file (`3`), a `diff` whose `failOn` tripped (`3`),
an `explain` with several candidates (`2`). A `scan` or a `component` the call names
that does not exist fails too, listing the ones that do; a `diff` `symbol` no Slice holds fails
naming that Symbol alone.

Rule MC-6: the server **keeps ten scans**. A scan is an IR and its pages, tens of megabytes on a
large workspace, and every question that names none makes one, so a session of hours would
otherwise fill the temporary directory in proportion to its questions. Making an eleventh removes
one of the others: the least recently used of those a question made for itself and no call has named
since, which nobody holds on to, and only when there is none the least recently used of the rest. So
the scan an agent takes before it edits, to `diff` against afterwards, outlives any number of
`explain`s in between. An id is never given to a second scan, and a call naming a removed one is told
so, and which ones the server still holds.

## 4. Verifiable Properties

| ID | Input | Expected |
|---|---|---|
| MC1 | `tools/list` | The five tools of §3, each with an input and an output schema |
| MC2 | `scan` over a TypeScript workspace, then `workspace` and `component` naming that scan | The census lines of `aburi scan` over the same tree; `workspace.md` and every `components/<id>.md` that run writes, byte for byte |
| MC3 | `explain` of a full Symbol id, of a file, of a Symbol's whole name another name holds, of a part of a name several Symbols hold, and of a glob they all match | The stdout of `aburi explain <target> --ir <the scan's IR>`, with exit `0`, `0`, `0`, `2` and `0`; a `target` nothing matches fails with `No matches` |
| MC4 | `workspace`, `component` or `explain` naming no scan, twice | Each scans afresh and says which scan it read, `scan-1` then `scan-2` |
| MC5 | `diff` with `refspec: "HEAD..HEAD"` over an uncommitted edit, as Markdown and as JSON | `diff.md` and `diff.json` of `aburi diff HEAD..HEAD`; nothing written in the workspace |
| MC6 | `diff` with `base` and `head` naming two scans, before and after an edit, with another `diff` between the scans | The report of `aburi diff --base <first IR> --head <second IR>`, its title naming `scan-1/aburi.ir.json` and `scan-2/aburi.ir.json` |
| MC7 | `diff` with a `failOn` that trips, with and without `FORCE_COLOR=1` in the server's environment | Not a failure: the report, exit `3`, and the tripped clause on stderr, uncoloured |
| MC8 | `diff` with `symbol` naming a changed Symbol, and one naming no changed Symbol | The Slice holding it and its members' changes; the second fails, naming the Symbol |
| MC9 | `component` or `scan` naming one that does not exist | Fails, listing the ids that do |
| MC10 | A workspace whose language plugin cannot be loaded | `scan` fails with the CLI's message and exit `3` |
| MC11 | Two `diff` calls sent at once | The second run starts once the first has exited |
| MC12 | `aburi-mcp` over stdio, then stdin closed | The tools listed and a `scan` answered; the process exits and its directory is gone |
| MC13 | `aburi-mcp --bogus`; `aburi-mcp --cwd` naming a path that does not exist, one under a file, a file, a directory it may not enter, or one `opendir` refuses with `EPERM`; one `opendir` fails on with `EIO` | exit 2, the argument named on stderr; the directory named with what is wrong with it (`cannot be read (EACCES).`), and the usage. A path under a file is missing, as on Windows; exit 1, `--cwd <path> cannot be read (EIO).` and no usage |
| MC14 | A `scan` the client cancels while a plugin that holds `SIGTERM` is loading, then another call | The run's process has exited before the next call is answered, and the cancelled scan is given no id |
| MC15 | A workspace whose `node_modules` holds an `@aburi/cli` | Every run starts that CLI, and each run names its bin |
| MC15a | A `scan` after each step: the workspace's `@aburi/cli` linked to a directory, linked to another, then removed; the same mapped by a PnP runtime, then dropped from its map; the same linked under a PnP runtime of another project | Each scan starts the first CLI, the second, then the server's own |
| MC15b | A workspace whose `@aburi/cli` has a `package.json` that does not parse, has none, has one that is a directory, declares a `bin` file that is not there, is a file, or links to a directory since removed | Each `scan` fails before any run, saying the workspace's `@aburi/cli` cannot be run, naming the path and what is wrong with it |
| MC16 | `explain` with a `target` of `--output`, `--config` or `-x`; `diff` with a `refspec` of `--config=<path>` | Each read as the target or the refspec: no matches, and not a valid ref spec; nothing written in the workspace |
| MC17 | `explain` naming a scan after the tree was edited | That scan's answer, from one run |
| MC18 | A scan that exits `1` after writing its IR, one that writes an IR cut short, and one that writes no `workspace.md` | Each call fails saying what the run lacks; the first two are given no id |
| MC19 | `--config` given to the server, `maxBytes` or `failOnScope` given to `diff` | The run is given `--config`, `--max-bytes` or `--fail-on-scope` with the value |
| MC19a | `aburi-mcp --cwd <dir> --config cfg/alt.json` started in another directory | Every run reads `<dir>/cfg/alt.json` |
| MC20 | A `diff` of `HEAD..HEAD` the client cancels while a plugin that takes away the CLI's `SIGTERM` handling is loading | The base worktree is unregistered and removed once the run is killed, and the server's directory holds no run's temp dir |
| MC21 | A diff, or the server closing, where the directory cannot be removed | The report answered, or the server closed, and the directory named on stderr |
| MC22 | The server closing, or `aburi-mcp`'s stdin closing, while a run is going | The run's process ends, and the server's directory is removed |
| MC23 | `scan`, `workspace`, `component`, `explain` and `diff` of `HEAD..HEAD` in a workspace whose language plugin cannot be loaded, whose own `@aburi/cli` has a `package.json` that does not parse, that is not there, and that is a file; and the calls of MC9 | Each fails, with a structured result its tool's output schema admits |
| MC24 | `scan` once the server's `--cwd` was removed, and once a file was written in its place; `explain` of an earlier scan once it was removed | Fails, naming the directory and that it does not exist or is not a directory, not the Node binary; the `explain` with the scan it read |
| MC25 | `scan` twice, then `diff` of `HEAD..HEAD`, then `scan` again, over an unchanged workspace, under `ABURI_LOG_LEVEL=debug` | The first scan extracts every file, and the second, both scans of the diff and the scan after it take every file from the cache, which removing the diff's directory left as it was; the server's directory holds nothing but the cache and the scans it keeps |
| MC26 | `scan`, then the server's `cache/` removed, then `scan` twice, under `ABURI_LOG_LEVEL=debug` | The second scan extracts every file, and the third takes every file from the cache the second made again; nothing is reported |
| MC27 | Two `scan`s where the link to the server's cache cannot be made, under `ABURI_LOG_LEVEL=debug` | Each run keeps a cache in its own directory, so the second extracts every file again; the server reports the first link it could not make on its stderr, once |
| MC28 | A `scan` that fails before its run starts (the workspace's `@aburi/cli` has a `package.json` that does not parse), then `scan` once that `@aburi/cli` is removed | The server's directory holds nothing but the cache after the first; the second is `scan-1` |
| MC29 | `scan`, then `workspace` naming it, then `diff` of the working tree in each format, over a workspace whose config sets `output.format` to `json`, and to `md` | Each scan answers with its Components, `workspace` with the scan's `workspace.md`, and `diff` with `diff.md` and with `diff.json` |
| MC30 | `explain` of `*` with no `maxBytes`, and with `maxBytes: 300`; `explain` of `*` where the workspace's CLI refuses `--max-bytes` | The run given `--max-bytes 65536`; the stdout of `aburi explain '*' --ir <the scan's IR> --max-bytes 300`, opening with `> ⚠ **The first`; the stdout of the run made again without it, uncapped, after the refused one |
| MC31 | `diff` of `HEAD..HEAD` with `baseConfig: "base"` and `format: "json"`, where the committed config ignores a package the working tree's does not | The run is given `--base-config base`; the answer names `HEAD:aburi.json` and `aburi.json` under `base.config` and `head.config`, and counts the package's Symbols as added |
| MC32 | A `scan`, then ten `workspace` calls naming none, then `workspace` naming `scan-2`; `workspace` naming `scan-3`, then one more naming none | The server's directory holds `scan-1` and `scan-3` to `scan-11`; the call fails, saying `scan-2` was removed to save space and naming those it holds. `scan-12` is made and `scan-4` removed |
| MC33 | Eleven `scan` calls, `scan-1` named by a `workspace` before the last | `scan-2` is removed, and `scan-1` kept |

## 5. Design Decisions

### 5.1 Why a package of its own, not `aburi mcp`

The protocol SDK and its schema library would ride along with every `@aburi/cli` install, the
GitHub Action's included, to serve a use most installs never have. A package that depends on the
CLI keeps the CLI's dependencies what they are, and its version is the CLI's it was released with.

### 5.2 Why a process per call, not the CLI's functions in the server

The CLI's functions would answer faster by the cost of starting Node, a fraction of a second against
the seconds of a scan. In exchange the server would share its process with every plugin the
workspace loads: a `console.log` in a plugin would write into the protocol stream, a
`process.exit()` would end the server, and module state a plugin keeps would carry from one call
to the next where the CLI starts clean. A process per call also makes every answer the CLI's own
output rather than a second rendering of it.

### 5.3 Why every question scans, unless it names a scan

An IR on disk says nothing of the edits made since it was written, and an agent is the one making
them. Answering from the newest scan the server made would be as stale. A scan the call names is
reused, because then the agent chose it; one it does not name is made, because then the agent
asked about the tree.

### 5.4 Why the workspace's CLI before the server's own

The workspace's CLI is the version the workspace pinned and its CI runs, so an answer is the one
an `aburi scan` run there gives. The server's own, fetched by `npx`, is whatever version the server
was released with, and another version can write another IR from the same source. Which plugins load
does not decide it: either CLI imports them from the workspace's `node_modules` first (Rule MC-2).

### 5.5 Why stdio only

The server answers about the files of the machine it runs on, for the agent that started it.
A network transport would add a listener, and the authentication it then needs, to serve a client
that is already its parent process.
