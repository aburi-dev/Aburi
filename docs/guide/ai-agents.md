---
description: "Aburi MCP server: lets an AI coding agent such as Claude Code ask what its edits did, what a component exposes and what a function reaches."
---

# MCP server for AI coding agents

`@aburi/mcp` puts Aburi behind the [Model Context Protocol](https://modelcontextprotocol.io), so
an agent such as Claude Code can ask what its edits did, what a component exposes, or what one
function reaches, and read the same report a reviewer would. The server runs the `aburi` CLI for
every question and answers with what it printed. It holds no model and calls none: the facts are
Aburi's, and the reading is the agent's.

## Set it up

Install the server beside the CLI and the plugins your `aburi.json` names:

```bash
pnpm add -D @aburi/mcp @aburi/cli @aburi/lang-typescript
```

Then register it with the agent, from the workspace root. For Claude Code:

```bash
claude mcp add aburi -- pnpm exec aburi-mcp
```

Most other clients take a JSON entry:

```json
{ "mcpServers": { "aburi": { "command": "npx", "args": ["-y", "@aburi/mcp"] } } }
```

The server runs the `@aburi/cli` your workspace installed, so its answers match the `aburi scan`
you and your CI run, and its own where the workspace has none. Either one loads the plugins in your
workspace's `node_modules`. The server looks the CLI up again for each run, so an install
while it runs is picked up. It finds a CLI installed under Yarn PnP too, though that CLI still looks
for a plugin named by its package in `node_modules`, and a scan stops where it is not there. `--cwd <path>` serves another directory (a `--cwd`
that is missing, not a directory, or cannot be read makes `aburi-mcp` exit 2 at startup), and
`--config <path>` passes a config file to every run.

## What the agent can ask

| Tool | Answers with |
|---|---|
| `scan` | The census of a fresh scan, and an id for it (`scan-1`, `scan-2`, …) |
| `workspace` | The workspace overview: Components, the dependencies between them, the effects they reach |
| `component` | One Component's page: its public API, its Symbols, and the effects each reaches |
| `explain` | One Symbol, every Symbol of a file, every Symbol a glob (`*Service.create*`) matches, or the candidates a name matches; a file's or a glob's answer is capped at 64 KiB unless `maxBytes` says otherwise |
| `diff` | The report of a change, as Markdown or JSON, or the one Slice holding a given Symbol |

`workspace`, `component` and `explain` scan the working tree first, since the agent is the one
changing it between calls. To ask several questions of one scan, call `scan` once and pass its id
as `scan`.

`diff` takes either a `refspec`, as `aburi diff` does, or two sides:

- `{ refspec: "main...HEAD" }` is what the branch changed since the last commit it and `main` both
  descend from, uncommitted edits included, because a head naming the commit checked out is read
  from the working tree. Two dots, `main..HEAD`, compare with `main` as it is now, so what `main`
  gained since reads as undone.
- `{ refspec: "v1.2.0..v1.3.0" }` is what the release changed, read as committed unless `v1.3.0`
  is what is checked out.
- `{ refspec: "HEAD..HEAD" }` is what the uncommitted edits did.
- `{ base: "scan-1", head: "scan-2" }` is what changed between two scans, so an agent can scan,
  edit, scan again and see exactly what its edit did.

`baseConfig`, `failOn`, `failOnScope` and `maxBytes` work as their [CLI options](../reference/cli.md#aburi-diff) do: a
tripped gate still answers with the report, and says which clause tripped. `symbol` narrows the
answer to the [Slice](./reading-the-report.md#a-slice) holding that Symbol, with the change of each of its
members.

## What it leaves alone

The server writes only in a temporary directory of its own, removed when the agent disconnects,
so no `.aburi/` appears in the workspace. Its scans share one extraction cache there, so a scan
after an edit extracts only the files the edit reaches. It holds ten scans: past that the least
recently used goes, first of all those a question made for itself and no later one named, and a
question naming a removed scan is told so. It runs one question at a time, and a
question the agent cancels ends the run answering it.

The [design document](../design/mcp-server.md) has the full contract.
