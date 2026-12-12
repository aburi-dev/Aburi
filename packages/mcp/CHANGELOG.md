# @aburi/mcp

## 0.2.0

### Minor Changes

- 4945fc2: `aburi diff --fail-on-scope exported` makes every `--fail-on` clause count only the changes to what another module can reach by name: a Symbol whose `visibility` is `public` and whose every enclosing class or object is too. Deleting an unexported helper, a `private` or `protected` method, or a method of a class its module keeps to itself no longer trips `--fail-on removed`. A pair counts when either revision exports the Symbol, so un-exporting a function still counts as a change. The value may now be a comma-separated list, and `non-test,exported` narrows both ways; the tripped line says `among exported Symbols` and `outside test files` for what it left out. `all` beside another name, an empty name and any other name exit 2. The action's `fail-on-scope` input and the MCP server's `failOnScope` take the new values, and `FailOnScope` in `@aburi/cli`'s API is now `{ nonTest, exported }` rather than a string, with `changeScope` building the `ChangeScope` that `evaluateFailOn` takes.

### Patch Changes

- cafed1a: The MCP server looks up the workspace's `@aburi/cli` again for every run, so one updated while the server runs is the one run, where the server kept running the copy it first found (and, once that copy was pruned, failed every call with `ENOENT`). Under Yarn PnP it asks PnP's runtime for every run. A workspace `@aburi/cli` that is there but cannot be run now fails the call, naming its path and what is wrong with it: a directory with no `package.json`, a file, or a link to a directory since removed, each of which fell back to the server's own CLI without a word. A CLI reachable only through `NODE_PATH` or the global folders is no longer run.
- f93bbb8: The MCP server's runs share one extraction cache in the server's directory, so a `scan`, or a `diff` that scans, takes every file an earlier call extracted and the workspace has not changed since, where each run kept a cache of its own that no later run read. A scan of an unchanged workspace now extracts no file again, and the server's directory no longer holds a copy of the cache for every scan it keeps. A run whose link to the shared cache cannot be made keeps a cache of its own, as before, and the server says so once on its stderr.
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
