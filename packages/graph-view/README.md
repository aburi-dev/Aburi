# @aburi/graph-view

The graph view of an `aburi.ir.v1` document: static files a browser opens from disk to browse the
Component graph, a Symbol's callers and callees, the path from a boundary to an effect it reaches
and, laid over it, what an `aburi.diff.v1` changed. `aburi scan --graph` and `aburi diff --graph`
write it to `graph/` in the output directory.

The contract is [`docs/design/graph-view.md`](../../docs/design/graph-view.md).

## What it writes

| File | What it holds |
|---|---|
| `index.html` | The page, with no data |
| `viewer.js` | The viewer, one script with no imports |
| `data/workspace.js` | The Components and their edges, each file's chunk, and the diff's counts, Slices and removed Symbols |
| `data/index.js` | Every Symbol id, for the search box |
| `data/chunks/<n>.js` | The Symbols of a group of one Component's files, at most 2,000 unless one file holds more |

Each data file is a script that calls `aburiGraph(...)` with one JSON document: a page opened from
disk may load a script beside it, but may not fetch one. The viewer loads a chunk when a view needs
its Symbols, so a large workspace opens as fast as a small one.

## Use

```ts
import { GRAPH_VIEWER_SCRIPT, projectGraph, readGraphViewer } from "@aburi/graph-view"

const files = [
  { path: GRAPH_VIEWER_SCRIPT, contents: await readGraphViewer() },
  ...projectGraph({ ir, diff }),
]
```

| Export | What it does |
|---|---|
| `projectGraph({ ir, diff, changedSource? })` | Yields the page and every data file, a file at a time. `diff` is `null` for the view of a scan; otherwise its head must be `ir`. `changedSource` is what `projectDiff` (`@aburi/markdown-projection`) takes: with the same one, the view shows the lines of source `diff.md` does |
| `readGraphViewer()` | Reads the built viewer script, which the page loads as `viewer.js` |
| `graphDocumentOf(contents)` | Reads a data file back into its document, refusing one that does more than hand one over |
| `GRAPH_INDEX_HTML`, `GRAPH_VIEWER_SCRIPT`, `GRAPH_WORKSPACE_DATA`, `GRAPH_INDEX_DATA`, `graphChunkPath(n)` | Where each file goes, relative to the view's directory |
| `CHUNK_SYMBOL_LIMIT` | The most Symbols a chunk holds, unless one file alone holds more |

The documents' types (`GraphWorkspace`, `GraphChunk`, `GraphSymbol`, …) are exported too.

## Install

```bash
pnpm add @aburi/graph-view
```

The CLI depends on it; install it on its own only to write a view from an IR some other way.
