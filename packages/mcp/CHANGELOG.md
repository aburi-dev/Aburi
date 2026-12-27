# @aburi/mcp

## 0.4.0

### Minor Changes

- 8473d52: `aburi diff --fail-on` takes clauses for what a change does to the database, to a route's guards and to the callers of an endpoint:
  
  - `effect-added` and `effect-removed` count the Symbols that gained or lost an effect, and `effect-added:db.write` those of one kind. A client renamed, or a write wrapped in a transaction, is no new effect.
  - `middleware-removed` counts the routes left without a middleware that ran ahead of them: a guard deleted from a route, an `app.use` or a Fastify hook deleted or narrowed, or a guarded endpoint registered again without its guard. A guard moved between a route, its router and its mount is still there.
  - `route-removed` counts the endpoints nothing serves any more, those under a router whose mount path changed included, and `route-changed` the Symbols that answer another endpoint than before. A line on stderr names a framework whose routes no scan records a path for.
  
  The line a tripped clause prints says what was gained, lost or moved.
  
  The gate can be written in the config, as `diff.failOn` and `diff.failOnScope`, and applies wherever `aburi diff` runs without `--fail-on` and `--fail-on-scope`, in the GitHub Action and the MCP server too. A diff of two refs reads it from the base revision, with the `testFiles` it goes by, so a pull request is not judged by a gate it edits; one that edits what the scans read is warned about. `aburi doctor` checks it.

### Patch Changes

- Updated dependencies: `@aburi/cli@0.13.0`

## 0.3.0

### Minor Changes

- 7123ebe: The server keeps ten scans instead of every one it made. Each question that names no scan makes a new one, an IR and its pages, and they stayed on disk until the connection closed, so a long session filled the temporary directory in proportion to its questions. The least recently used scan goes first, and among them one a question made for itself before one a call asked for or named, so the scan taken before an edit is still there to `diff` against. A call naming a removed scan is told it was removed and which the server holds, and no id is given twice.

### Patch Changes

- 32807e6: A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
- 827589c: `aburi explain create` answers with the Symbol named `create` where `createOrder` and `OrderService.create` exist too. A plain argument was only ever a substring, so a name another name holds was ambiguous (exit 2) and its Symbol was reached by its full id alone. It exits 0 now. When several Symbols have exactly that name, they are the only candidates listed. The candidate list of an ambiguous name stops at 50 ids and counts the rest, so `aburi explain`, and the MCP server's `explain` with it, no longer writes a workspace's worth of them.
- 9c334e7: `aburi-mcp --cwd <dir> --config <path>` looks for a relative `--config` from `<dir>`, as `aburi --cwd` does. It was resolved against the directory the MCP client started the server in, so every call failed with `No config file at` a path under that directory.
- 7123ebe: A workspace whose `@aburi/cli` declares a bin that is not there, as in a monorepo that has not built it, fails a call with the path and what to do, `… does not exist (it is build output; build the workspace, or install a published @aburi/cli)`, in place of Node's `MODULE_NOT_FOUND` stack.
- Updated dependencies: `@aburi/cli@0.12.0`

## 0.2.0

### Minor Changes

- 2e1943a: Add `aburi diff <base>..<head> --base-config <path>`, which scans the base with a config of its own: a file, or `base` for the base revision's own copy of the config the head reads. A branch's `aburi.json` edits then show in the diff. When the two configs differ, `diff.json` records each side's under `base.config` and `head.config`, `diff.md` notes it under the Summary, each scan's `pluginOptions` warning is labelled by side, and a warning names each plugin only one config lists. A base copy that is missing, is not a file, or does not load is refused before anything is checked out.
  
  The MCP server's `diff` tool takes `baseConfig`, and the GitHub Action takes `base-config`, both forwarded to `--base-config`.
- b80fb7a: `aburi diff <base>...<head>` compares the head with the merge base of the two refs, the last commit both descend from, as a GitHub compare URL and `git diff main...HEAD` do, so a branch is no longer charged with undoing what `main` gained after that commit. The head is read as with two dots, the working tree when it names the commit checked out. `diff.json` names the merge base by its full commit id, and the base's warnings and failures are labelled `merge base <abbreviated id> of "<base>" and "<head>"`, with its paths written `<abbreviated id>:<path>`. Refs with no common history, or with more than one merge base, are refused at exit 2 before any worktree is made, the second naming each merge base. The three-dot form was a syntax error before.
  
  The MCP server's `diff` tool takes the same form in `refspec`.
- aed9a58: `aburi explain` takes a glob: an argument holding `*` or `?` that is not a Symbol id or a file path answers with every Symbol whose whole qualified name it spells, `*` standing for any run of characters and `?` for one, case-sensitively. `aburi explain '*Service.create*'` prints `InvoiceService.createInvoice` and `OrderService.create` one after another, separated by `---`, and exits 0, where a substring that several Symbols hold still lists them and exits 2. A glob nothing matches is `No matches`, exit 1, as a substring is.
  
  `aburi explain --max-bytes <n>` caps a file's or a glob's answer at n UTF-8 bytes, keeping whole Symbol pages in order under a first line saying how many are shown (`> ⚠ **The first 2 of 40 Symbols that match "*Service*" are shown**, …`); a single Symbol is never cut. `explain --help` now names the glob form.
  
  Library surface: `ExplainOutcome` gains `kind: "glob"`, shaped like `kind: "file"`, and both carry `leftOut`, the number of Symbols `maxBytes` left out after the ones in `symbols`.
  
  The MCP server's `explain` tool takes a glob too, and caps a file's or a glob's answer at `maxBytes`, 65536 unless given, so `*` cannot bring back the page of every Symbol in the workspace. A workspace CLI that does not know `explain --max-bytes` answers uncapped.
- 4945fc2: `aburi diff --fail-on-scope exported` makes every `--fail-on` clause count only the changes to what another module can reach by name: a Symbol whose `visibility` is `public` and whose every enclosing class or object is too. Deleting an unexported helper, a `private` or `protected` method, or a method of a class its module keeps to itself no longer trips `--fail-on removed`. A pair counts when either revision exports the Symbol, so un-exporting a function still counts as a change. The value may now be a comma-separated list, and `non-test,exported` narrows both ways; the tripped line says `among exported Symbols` and `outside test files` for what it left out. `all` beside another name, an empty name and any other name exit 2. The action's `fail-on-scope` input and the MCP server's `failOnScope` take the new values, and `FailOnScope` in `@aburi/cli`'s API is now `{ nonTest, exported }` rather than a string, with `changeScope` building the `ChangeScope` that `evaluateFailOn` takes.

### Patch Changes

- cafed1a: The MCP server looks up the workspace's `@aburi/cli` again for every run, so one updated while the server runs is the one run, where the server kept running the copy it first found (and, once that copy was pruned, failed every call with `ENOENT`). Under Yarn PnP it asks PnP's runtime for every run. A workspace `@aburi/cli` that is there but cannot be run now fails the call, naming its path and what is wrong with it: a directory with no `package.json`, a file, or a link to a directory since removed, each of which fell back to the server's own CLI without a word. A CLI reachable only through `NODE_PATH` or the global folders is no longer run.
- 21566fe: `aburi-mcp --cwd` checks its directory as `aburi --cwd` does. A directory it may not list or enter is refused as `cannot be read (EACCES)` rather than with the filesystem's whole message, one whose listing a Windows ACL denies is refused at startup rather than at the first run, and one the filesystem fails to answer for (`EIO`) exits 1 without the usage, not 2.
- f93bbb8: The MCP server's runs share one extraction cache in the server's directory, so a `scan`, or a `diff` that scans, takes every file an earlier call extracted and the workspace has not changed since, where each run kept a cache of its own that no later run read. A scan of an unchanged workspace now extracts no file again, and the server's directory no longer holds a copy of the cache for every scan it keeps. A run whose link to the shared cache cannot be made keeps a cache of its own, as before, and the server says so once on its stderr.
- ca63901: Add `output.format`, `output.compact`, `output.mermaid` and `output.emoji` to `aburi.json`. `format` and `compact` stand in for `--format` and `--compact` when no flag is given, and the new `--no-compact` overrides a `compact: true` for one run. `mermaid: false` lists the Component dependencies of `workspace.md` without a Mermaid graph, and `emoji: false` names every section of `diff.md` in words alone: its heading, the Overview, the size cap's note, the section named beside an entry written elsewhere and a generated file's count of dropped changes. The ⚠ of a badge or warning stays.
  
  `aburi diff` now reads the config with IR files and `--output-dir` too, since the config decides what the report holds: a config there that does not parse or is invalid fails the run with exit 2. The scans of a ref diff and of `aburi explain` keep their IR whatever `output.format` says, and `aburi explain --no-rescan` names a config's `"md"` format when it finds no IR. The MCP server asks every scan and diff for both formats, so a config that leaves one out does not leave a tool without its answer.
  
  `projectDiff` takes `emoji` and `projectWorkspace` takes `mermaid`, both defaulting to `true`.
- Updated dependencies: `@aburi/cli@0.11.0`

## 0.1.1

### Patch Changes

- 06326d4: Say which tree `aburi diff` reads as the head: the working tree when the head names the commit checked out, and the commit itself otherwise. The `diff` tool's description and both READMEs said it was always the working tree.
- b029985: A `--cwd` that is missing, not a directory, or cannot be read makes `aburi-mcp` exit 2 at startup. Once that directory goes away or is replaced by a file, each call that starts a run fails naming the directory rather than the Node binary. A scan's files now live in a directory named after its id, so a `diff` of `scan-1` and `scan-2` names those two in its title whatever ran between them, and a scan after a failed one is `scan-1` in `scan-1/`. Every failed call now carries a structured result that conforms to its tool's output schema, a call whose run cannot start included (its directory is at fault, or the workspace's `@aburi/cli` does not load): those schemas mark `scan` and `components` optional.
- fa70efb: A plugin named by package (`lang-typescript`, `@myorg/aburi-x`) is now imported from the workspace's own `node_modules` first, and from where the CLI is installed only when the workspace has no such package. A CLI run by `pnpm dlx`, installed globally, or started by the MCP server from its own install now loads the plugins the project installed, and the action's `cli: dlx` loads them once the workspace is installed. The workspace's copy is resolved with the conditions Node's own `import` matches, `module-sync` and any `--conditions` given to Node included. A workspace copy that cannot be imported, its entry file or a module it imports missing included, fails the scan instead of falling back to the CLI's copy, and a package neither place holds fails naming both. `aburi diff` imports the base scan's plugins from the head's `node_modules`.
- Updated dependencies: `@aburi/cli@0.10.0`

## 0.1.0

### Minor Changes

- 94d60cb: Add `@aburi/mcp`, an MCP server for AI coding agents. Its `scan`, `workspace`, `component`, `explain` and `diff` tools answer with what a run of the workspace's own `aburi` CLI prints and writes, one call at a time, writing only in a temporary directory of its own.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
- 6e1e180: Answer the `scan` tool with the census lines of `aburi scan` alone. The run also prints the path of each file it wrote, and those name a directory of the server's own that the caller cannot use; they are left out of the answer, for a workspace CLI of any version.
- Updated dependencies: `@aburi/cli@0.9.0`
