# @aburi/mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that answers an AI coding
agent's questions about a workspace: what a change did, what a component exposes and which
effects it reaches, what one Symbol is. Every answer is the output of a run of the `aburi` CLI,
byte for byte, so the agent reads the report a reviewer reads.

The server holds no model and calls none. It speaks MCP over stdio.

## Install

Install it beside the CLI and the plugins your `aburi.json` names:

```bash
pnpm add -D @aburi/mcp @aburi/cli @aburi/lang-typescript
```

Then point the agent at it. For Claude Code:

```bash
claude mcp add aburi -- pnpm exec aburi-mcp
```

For a client configured with JSON:

```json
{ "mcpServers": { "aburi": { "command": "npx", "args": ["-y", "@aburi/mcp"] } } }
```

Each run starts the `@aburi/cli` the workspace installed, the one Node resolves from the directory
the server serves upward, so `npx -y @aburi/mcp` in a workspace with `@aburi/cli` installed answers
as `aburi scan` there would. In a workspace with none, the server runs the CLI it was installed
with, which still loads the plugins `aburi.json` names from the workspace's `node_modules`. The CLI
is resolved again for each run, so an install while the server runs is picked up, under Yarn PnP
too. A workspace `@aburi/cli` that is there but cannot be run fails the call, naming its path.

```
aburi-mcp [--cwd <path>] [--config <path>]
```

`--cwd` names the workspace (default: the current directory): a `--cwd` that is missing, not a
directory, or cannot be read or entered makes `aburi-mcp` exit 2 at startup, and one the
filesystem fails to answer for (`EIO`) exits 1. `--config` is passed to every
run, as `aburi --config` takes it: a relative one is looked for from `--cwd`, not from the directory
the MCP client started the server in.

## Tools

| Tool | Input | Answers with |
|---|---|---|
| `scan` | — | The census lines of `aburi scan`, the scan's id (`scan-1`, …) and its Components' ids |
| `workspace` | `scan`? | That scan's `workspace.md` |
| `component` | `id`, `scan`? | That scan's `components/<id>.md`: the Component's public API, its Symbols and the effects they reach |
| `explain` | `target`, `scan`?, `maxBytes`? | `aburi explain <target>` over that scan: a Symbol, every Symbol of a file, every Symbol a glob (`*Service.create*`) matches, or the candidates a name matches. A file's or a glob's answer is capped at `maxBytes`, 65536 unless given |
| `diff` | `refspec`, or `base` and `head`; `baseConfig`?, `format`?, `failOn`?, `failOnScope`?, `maxBytes`?, `symbol`? | `diff.md`, `diff.json` under `format: "json"`, or the Slice holding `symbol` with its members' changes |

- `workspace`, `component` and `explain` scan the working tree first unless `scan` names an
  earlier scan, since the agent is the one editing the tree between calls.
- The server keeps ten scans and removes the least recently used beyond them, those a question made
  for itself before one a call asked for or named. A call naming a removed scan fails and says so.
- `refspec` is `<base>..<head>`, or `<base>...<head>` to compare the head with the merge base of
  the two, as a GitHub compare URL does. A head that names the commit checked out is read from the
  working tree, so `HEAD..HEAD` is what the uncommitted edits did; any other head is read as
  committed.
- `base` and `head` each take a scan's id or the path of an `aburi.ir.json`, so
  `{ base: "scan-1", head: "scan-2" }` is what changed between two scans, committed or not.
- `baseConfig` is `--base-config`, for a `refspec`: `base` scans the base with its own copy of the
  config the head reads, so the diff shows what an edit to `aburi.json` changed.

- `maxBytes` caps `diff.md`. The uncapped report a capped one points to is not returned; the call
  without `maxBytes`, or with `format: "json"`, has every change.

Every answer also carries a structured result: the text, and each run's bin, arguments, exit code
and stderr. What a run wrote on stderr is the answer's second text block, since a scan's warnings
qualify what it answered. A call fails (`isError`) when its run gave no answer, saying what it
lacks before the run's stderr, or when it names a scan, a Component or a Symbol that does not
exist.

Calls run one at a time. A cancelled call ends its run, and the server writes only in a directory
of its own under the system's temporary directory, removed when the connection closes. A diff's
base worktree is made there too, so a diff killed before its own cleanup (any cancelled diff on
Windows) leaves nothing behind in the repository. Nothing is written in the workspace.

## See also

- [`docs/design/mcp-server.md`](../../docs/design/mcp-server.md) — the contract.
- [`@aburi/cli`](../cli) — the commands each tool runs.
