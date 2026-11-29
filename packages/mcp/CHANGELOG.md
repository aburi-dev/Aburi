# @aburi/mcp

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
