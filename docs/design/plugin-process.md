# Plugin Processes

The contract of `@aburi/plugin-process`: the helper a JavaScript plugin drives a parser or
classifier written in another language with, as one long-lived process that answers JSON-RPC
requests over stdio.

See: [`lang-plugin.md`](./lang-plugin.md) §3 (the lifecycle that opens and closes it), §4.2 (the
opaque tree), §7 (what a failed file costs), §8 (parser options)
Implementation: [`packages/plugin-process`](https://github.com/aburi-dev/Aburi/tree/main/packages/plugin-process)

---

## 1. Purpose

Tree-sitter WASM parses Python and Go, but what needs more than syntax lives in tools written in
those languages: module resolution the way `go/packages` does it, the types a Python checker
infers. A plugin is a JavaScript module the CLI loads into its own process, so it cannot call
them. This package lets it run one as a process of its own and ask it about each file.

It adds nothing to the plugin contract. The plugin is still a JavaScript plugin, loaded,
registered and called the way every other one is; the process is a detail of how it computes its
answers. The tree `parseFile` returns is already the plugin's own type, so it can be the JSON the
process answered with, and `extractSymbols`, `walkBody` and `normalizeAst` read that tree in the
plugin's process.

## 2. Usage

```ts
import { createPluginProcess, type PluginProcess } from "@aburi/plugin-process"

let parser: PluginProcess

export const plugin: LanguagePlugin<PythonTree, PythonNode> = {
  // manifest (with its languageId), fileExtensions, capabilities …
  async init(ctx) {
    parser = createPluginProcess({
      command: "python3",
      args: ["-m", "aburi_python"],
      cwd: ctx.workspaceRoot,
      onStart: (started) =>
        started.request("initialize", { workspaceRoot: ctx.workspaceRoot }, { timeoutMs: 60_000 }),
    })
    try {
      await parser.start()
    } catch (error) {
      // A plugin whose init fails is not cleaned up, so it ends what it started.
      await parser.close()
      throw error
    }
  },
  async cleanup() {
    await parser.close()
  },
  async parseFile(file) {
    const tree = (await parser.request("parse", file)) as PythonTree
    return { tree, errors: tree.errors, imports: tree.imports }
  },
  extractSymbols: (tree, ctx) => tree.symbols.map((node) => candidateOf(node, ctx)),
  walkBody: (symbol) => bodyOf(symbol.bodyNode),
  normalizeAst: (symbol) => symbol.fullNode.normalized,
}
```

`createPluginProcess(options)` starts nothing. The first request starts the process, or `start()`,
which resolves once the system has started the process and `onStart` has finished, and rejects as
a request would. Starting it from `init` is where a parser that cannot run ends the scan with exit
`3`, naming the plugin, rather than withdrawing every file of its language; it also keeps an
expensive start-up out of the first file's `parseTimeoutMs`. With no `onStart`, nothing is asked of
the process, so `start` shows only that the command could be started: a process that exits at once
passes it, and the requests after it fail instead. A parser that has to answer to show it runs is
asked in `onStart`. A plugin that leaves `start` out starts no process for a scan with no file of
its language.

`onStart` runs on each process the helper starts, the one that replaces a process that ended
included (PP-2), before any other request reaches it: a request made meanwhile, `start` included,
waits for it. What a parser has to be told before it reads a file, such as the workspace it loads,
goes there, because a new process starts knowing nothing. A parser that answers for one file from
what it read of others declares `capabilities.readsWorkspace` in its plugin's manifest, so that no
scan takes its answer from the extraction cache ([`performance.md`](./performance.md) Rule PF-29). The process `onStart` is given sends to
that process alone, each request bounded by its own `timeoutMs`; a request waiting on `onStart`
does not count that wait against its own. `onStart` sends through that process only: the helper's
own `request` and `start` wait for it to finish. Whenever none of its requests is waiting, from the
moment it is called and after each answer, it has the helper's `timeoutMs` to send the next or to
finish, and the start fails otherwise. A process that ends while none of them is waiting fails the
start at once, with what ended it.

| Option | Default | Meaning |
|---|---|---|
| `command`, `args` | — | Run as `spawn` runs them, with no shell between, so a `.cmd` or `.bat` on Windows is named as `cmd.exe` with `/c` and the script first among the args; named itself, it fails with `start-failed` saying so |
| `cwd` | the host's | The process's working directory |
| `env` | the host's | Variables set over the host's environment, each replacing the host's variable of that name (in any case, on Windows); one set to `undefined` is left out. On Windows, `spawn` passes the few the system needs, `PATH` and `SYSTEMROOT` among them, from the host even so |
| `timeoutMs` | `30000` | How long one request may wait for its answer, the process's start included. `request(method, params, { timeoutMs })` overrides it for one request. A value above 2^31−1 (about 24.8 days) waits that long |
| `maxResponseBytes` | `268435456` (256 MiB) | The longest line the process may write on stdout |
| `onStart` | none | Run on each process before any other request reaches it (above). When it rejects or throws, goes `timeoutMs` with none of its requests waiting, or loses its process, the process's start has failed (PP-1) |

Both numbers must be positive integers; anything else is a `RangeError` from
`createPluginProcess`, or from the `request` that passed it.

### 2.1 Workspace detection

A language plugin's workspace detector ([`component-detect.md`](./component-detect.md) §6) is asked
before `init`, and `aburi init` asks it with no `init` at all, so it cannot use the process `init`
starts. It starts a process of its own for the question and closes it before it answers:

```ts
async detectWorkspaces(ctx) {
  const detector = createPluginProcess({
    command: "python3",
    args: ["-m", "aburi_python"],
    cwd: ctx.workspaceRoot,
  })
  try {
    return (await detector.request("detectWorkspaces", {
      workspaceRoot: ctx.workspaceRoot,
      tools: ctx.tools,
      respectGitignore: ctx.respectGitignore,
    })) as DetectedWorkspace[]
  } finally {
    await detector.close()
  }
}
```

The answer is the detector's to give: Aburi checks it as it checks any detector's, so a process that
answers something other than a list of workspaces fails the detection with
`workspace-detector-invalid`, and a request that fails (PP-1) fails it with
`workspace-detector-failed`, naming the plugin, rather than withdrawing a file. A plugin
whose manifest declares detectors is asked when the workspace root holds a marker of one, so a scan
of a repository with none of them starts no process for it, unless a detector is declared with
`search`: that one is asked in every repository, and starts its process in each.

## 3. Protocol

JSON-RPC 2.0 messages, one per line, UTF-8, each ending in `\n`:

```
→ {"jsonrpc":"2.0","id":1,"method":"parse","params":{"path":"src/app.py","content":"…"}}
← {"jsonrpc":"2.0","id":1,"result":{"symbols":[…],"imports":[…],"errors":[]}}
← {"jsonrpc":"2.0","id":2,"error":{"code":-32000,"message":"cannot parse src/bad.py"}}
```

- The methods and the shape of `params` and `result` are the plugin's own. The helper sends what
  `request` is given and resolves with `result` as it was parsed.
- `params` is left out of a request `request` was not given params for.
- Answers may come in any order; each is matched to its request by `id`. A plugin may have several
  requests in flight. The core calls one plugin object for one file at a time; a scan that extracts
  on parser workers holds a plugin object, and so a process, on each.
- A line ending in `\r\n` is read as one ending in `\n`, and a blank line is ignored. A response
  may leave out `"jsonrpc"`.
- **Every other line on stdout is a fault**: a line that is not JSON, not an object, carries no
  numeric `id`, carries an `id` no request is waiting on, has neither `result` nor `error` or has
  both, or has an `error` that is not an object with an integer `code` and a string `message`.
  Diagnostics go to stderr, which the helper keeps the last 8,192 characters of and otherwise
  ignores.
- The process is to exit when its stdin closes. That is what it sees when its host exits, and how
  the helper first asks it to end (PP-2).

## 4. Failures

Rule PP-1: **a failed request rejects with a `PluginProcessError`**, whose `code` says how it
failed and whose message names the command line. Thrown from `parseFile`, it withdraws that one
file as an extraction failure ([`lang-plugin.md`](./lang-plugin.md) §7.2), with the code and the
message on `ScanResult.extractionFailures`, and the scan goes on.

| `code` | When | The process |
|---|---|---|
| `error-response` | The process answered with `error`: `<command> answered <method> with an error: <error.message>`, the error object, `data` included, on the error's `rpcError` | Kept |
| `exited` | The process ended with requests waiting: `<command> exited with code <n>` or `ended on <signal>`, then `. Its stdin had closed: <reason>` if it stopped reading its requests, and `. It wrote on stderr:` and its stderr's tail, if any. A request still waiting when another one's timeout ended the process gets it too, naming that request | Gone |
| `timeout` | No answer within `timeoutMs`: `<command> did not answer <method> within <n>ms` | Ended |
| `oversize` | A line passed `maxResponseBytes` | Ended |
| `protocol` | A line on stdout that answers no request (§3), quoted to its first 200 characters | Ended |
| `start-failed` | The command could not be started, whether `spawn` refused it outright or reported it: `Could not start <command>: <reason>`, with or without an `onStart`. Or `onStart` failed: `Could not start <command>: onStart failed: <reason>`, where a request it sent that failed gives the reason its own message, a process that ended while none was waiting gives what ended it, and one that stalled gives `it neither sent a request nor finished for <n>ms` | —, or ended when `onStart` failed |
| `abandoned` | See PP-3 | Not started |
| `closed` | `close` was called before the request was answered, or while `onStart` ran | Ended |

Rule PP-2: **a process that has ended is replaced by the next request**, so one file that kills
the parser costs that file alone: the request that met the fault, and any others in flight with
it, are rejected, and the next file is parsed by a fresh process, which runs `onStart` first. A
process the helper ends has its stdin closed and a second to exit; then it is sent `SIGTERM`, and
`SIGKILL` five seconds later if it is still running. On Windows either signal ends the process at
once (`TerminateProcess`), so the second after its stdin closes is all the warning it gets there.
Five seconds after `SIGKILL` the helper stops waiting. Once the process has exited, its pipes have
a second to close: a launcher that runs the parser without `exec`ing it leaves the parser holding
them, and the helper closes its own ends and leaves that parser running.

Rule PP-3: **after three processes in a row end without answering a request, no fourth is
started.** Answers to `onStart`'s requests do not count, so a process that answered only those, or
whose `onStart` failed, answered nothing. Every request after them rejects at once with
`abandoned`, quoting the last one's end, which for a process whose `onStart` failed is that
`start-failed`, until `close` is called. A parser that cannot start, or dies on its first line of
input, would otherwise be started again for every file of a scan.

## 5. Lifetime

Rule PP-4: **`close` ends every process the helper started**, the one running and any it is still
ending, and resolves once they have exited. A request still waiting rejects with `closed`, one
waiting on `onStart` included. A
request after `close` starts a new process, so a plugin object scanned twice opens and closes one
per scan through `init` and `cleanup`. A scan extracting on parser workers loads the plugin on
each, so it runs one process for each worker ([`lang-plugin.md`](./lang-plugin.md) §3).

Rule PP-5: **an idle process does not keep its host alive.** The process and its pipes are
detached from the host's event loop; only a waiting request's timer holds it, and a process being
ended until it has exited (PP-2), so a host awaiting `close` sees it resolve. A host that never
calls `close`, or that the user interrupts, still exits; the process then reads the end of its
stdin and exits too.

## 6. Verifiable Properties

| ID | Input | Expected |
|---|---|---|
| PP1 | `request("request", { file: "a.py" })`, then `request("request")` to a process that answers with the line it read | `{"jsonrpc":"2.0","id":1,"method":"request","params":{"file":"a.py"}}`, then the same with `"id":2` and no `params` |
| PP2 | Three requests at once, answered last-sent first, one with `\r\n` | Each resolves with its own result, from one process |
| PP3 | An `error` answer | `error-response` with its message, and its `code` and `message` on `rpcError`; the process kept |
| PP4 | The process exits, hangs past `timeoutMs`, writes a line over `maxResponseBytes` in one read or over several, or writes a line that is not an answer | `exited` with the stderr tail, `timeout`, `oversize`, `protocol`; the process gone and the next request answered by a new one |
| PP5 | The process exits with another request in flight | Both rejected with `exited` |
| PP6 | A process that exits on start, asked four times, then closed and asked again | `exited` three times, `abandoned` without a fourth start, then a start after `close` |
| PP7 | A command that does not exist | `start-failed` |
| PP8 | `close` with a request in flight, and with a process that holds `SIGTERM` and outlives its stdin | `closed`; each process gone; a later request starts a new one. `SIGTERM` ends any process at once on Windows, so Linux and macOS are where the escalation to `SIGKILL` runs |
| PP9 | `timeoutMs` `0` or `1.5` for the helper, `0` for one request, `maxResponseBytes` `-1`; `timeoutMs` 2^53−1 for the helper and 2^32 for one request | `RangeError` naming the option; requests answered after 50 ms |
| PP10 | A host that makes one request and never calls `close` | The host exits `0`, and the process after it |
| PP11 | A language plugin whose parser is a process, over a workspace scanned twice | One process per scan, gone when the scan ends, and the same IR both times |
| PP12 | The same plugin, whose parser answers nothing before an `initialize` its `onStart` sends, over a file the parser exits on | That file withdrawn with `exited`; the next file parsed by a new process |
| PP13 | An answer of over a megabyte whose multi-byte characters straddle the reads | Resolved whole |
| PP14 | A line that is `null` or an array, has a string `id`, neither or both of `result` and `error`, an `error` that is no object or has no integer `code`, or an `id` no request waits on | `protocol`; the process ended |
| PP15 | Two processes that end without answering, one that answers before it exits, then two more that end without answering | The next request starts a process and is answered (PP-3 counts ends in a row) |
| PP16 | A command `spawn` refuses outright, such as an empty one | `start-failed` three times, then `abandoned` |
| PP17 | `close` while a process a timeout ended is still ending, with a second one running, both holding `SIGTERM` | Resolves once both have exited |
| PP18 | A process that closes its stdin and keeps running | The next request rejects with `exited`, `Its stdin had closed:` and the reason. A Node process cannot close its stdin on Windows, so Linux and macOS are where this runs |
| PP19 | `close` of `sh -c "<parser> --hold; true"` | Resolves, the parser left running (PP-2) |
| PP20 | A host whose last step awaits `close` of a process that holds `SIGTERM` | The host exits `0` after `close` resolves, with the process gone |
| PP21 | `env` setting one variable and two of the host's to `undefined`, one named in another case | That variable set, the one named alike unset, the other unset on Windows alone, the host's other variables as they were |
| PP22 | `isPluginProcessError` over its own error, one from another copy of the package, one so named with another code, another error, and an object that is no error | `true` for the first two |
| PP23 | An `onStart` that tells the process a value, two requests at once for it, a request the process exits on, then another for the value | `onStart` run once on each of the two processes; each request for the value answered with it |
| PP24 | `start` twice and a request with `timeoutMs` 300 at once, with an `onStart` that waits 600 ms on the process | All resolve once `onStart` has finished, which ran once; the request is answered after it |
| PP25 | `start`, or a request, of a command that does not exist, with and without an `onStart` | `start-failed` `Could not start <command>: <reason>` each time |
| PP26 | An `onStart` that rejects, that throws before it returns a promise, whose request is answered with an error, or whose request the process exits on or does not answer in time; `start`, then two requests, then a third | `start-failed` `Could not start <command>: onStart failed: <reason>` three times, then `abandoned` quoting it |
| PP27 | `close` while `onStart` waits on the process, or on something else | The request waiting on it rejects with `closed` |
| PP28 | An `onStart` that the process answers, then four requests it exits on | `exited` three times, from three processes, then `abandoned` |
| PP29 | `start` with no `onStart`, then a request; `start` of a process that exits as it starts, with no `onStart`, with one that sends a request, and with one that waits on something else | The request answered by the process `start` started; `start` resolves, then rejects twice with `start-failed` quoting the exit, the second at once |
| PP30 | An `onStart` that sends nothing and never finishes, or that waits on the helper's own `request` after its last answer, with `timeoutMs` 300 | `start-failed` `Could not start <command>: onStart failed: it neither sent a request nor finished for 300ms` |
| PP31 | A language plugin whose `detectWorkspaces` asks its own process, over a workspace holding its marker, then over one holding none | The process's answer is the detection's, and the process has exited when detection returns; no process is started for the second |

## 7. Design Decisions

### 7.1 Why a helper, not a second kind of plugin

A plugin kind whose manifest names a command, with the core speaking the protocol, would put a
second implementation of every plugin method behind the boundary, each to be kept in step with
the in-process one: the tree, the candidates, the body walk, the classification. The tree a
language plugin hands the core is already opaque, so the boundary can sit inside the plugin, where
the plugin decides what crosses it — a whole tree per file, or one request per symbol — and the
core sees an ordinary plugin. Effects and framework plugins can use the helper the same way.

### 7.2 What carries across the boundary

- **The same IR from the same input.** The core reads the tree only through the plugin's methods,
  and the helper matches every answer to its request, so the IR depends on what the process
  answers and not on when. A process whose answers depend on more than its input (its own
  parallelism, an unordered map serialised as it stands) makes the IR vary, as a plugin doing the
  same in JavaScript would.
- **Withdrawal and timeouts.** A request that fails withdraws one file, as any throw from
  `parseFile` does. `parseTimeoutMs` still bounds a file's extraction, since it is read after
  `parseFile` returns; `timeoutMs` bounds a process that would never answer, which the core's
  cooperative budget cannot catch.
- **Recoverable parse errors** are part of what the process answers: the plugin returns them on
  `ParseResult.errors`, and the core reads them as it reads any plugin's.

### 7.3 Why one process per scan, not per file

Starting an interpreter costs tens of milliseconds, a type checker loading a module graph seconds;
once per file, that is minutes over five thousand files. One process answers every file, and only
a fault replaces it.

### 7.4 Why a hook for each start

A parser that keeps state across requests, such as a workspace it has loaded, loses it when the
helper replaces it (PP-2). Told only from `init`, the replacement would refuse every later file, so
one file that kills the parser would cost every file of its language after it. The helper cannot
replay what the first process was sent, since it cannot tell which requests set state; the plugin
names them once, in `onStart`, and the helper runs them on every process before anything else.

### 7.5 Why JSON-RPC over lines

It is the framing MCP's stdio transport uses, so Python and Go have libraries that speak it, and
a parser with none writes it in a few lines: read a line, write a line. A length prefix, as LSP
uses, would take a parser more code to frame and gain nothing a JSON text without raw newlines
needs.
