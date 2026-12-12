# Graph View

The contract of the graph view that `aburi scan --graph` and `aburi diff --graph` write: a set of
static files that a browser opens from disk to browse what the IR holds. It shows the Component graph,
a Symbol's callers and callees, the path from a route to the effect it reaches, and what a diff
changed.

See: [`cli-spec.md`](./cli-spec.md) §5 (`aburi scan`), §6 (`aburi diff`);
[`ir-schema.md`](./ir-schema.md) (what the view reads); [`effect-propagation.md`](./effect-propagation.md)
(the `derivedFrom` an effect trace follows); [`slice-view.md`](./slice-view.md) (the Slices it lists);
[`markdown-projection.md`](./markdown-projection.md) §6 (the change entries it repeats);
[`language-server.md`](./language-server.md) (the same facts in an editor)
Implementation: [`packages/graph-view`](https://github.com/aburi-dev/Aburi/tree/main/packages/graph-view)

---

## 1. Purpose

The IR holds a call graph at Symbol level, the edges between Components, the effects each Symbol
performs or reaches, and the boundaries a request or a job enters by. The Markdown pages summarise
them a Component at a time, and `aburi explain` answers for one Symbol. The graph view lets a
reader follow them: from a Component to the ones it depends on, from a route to the database write
it reaches, from a function to every caller of its callers, and from a change in a diff to the
Slice it belongs to.

It shows what the IR and the diff say and adds nothing to either. It edits nothing and makes no
request beyond the files beside it.

## 2. Writing it

`--graph` on `aburi scan` and on `aburi diff` writes the view into `graph/` under the output
directory, after the run's other outputs, and prints the path of its page as one more `→` line
(`--quiet` leaves the line out, as it does the others). `aburi scan --graph` writes the view of the IR
it scanned. `aburi diff --graph` writes the view of the head's IR with the diff laid over it (§6),
whichever form named the two sides: refs, or `--base` and `--head` files.

| File | What it holds |
|---|---|
| `graph/index.html` | The page: the layout and the styles, and no data |
| `graph/viewer.js` | The viewer, one script with no imports |
| `graph/data/workspace.js` | The Components, the edges between them, every file's chunk, and the diff's counts, Slices and removed Symbols |
| `graph/data/index.js` | Every Symbol id, for the search box |
| `graph/data/chunks/<n>.js` | The Symbols of a group of files (§4) |

- **The view is written whole.** Its files go into a directory beside `graph/`, which takes the
  place of `graph/` once every file is written. A run that fails part way leaves the earlier view
  as it was, and no half-written directory. A failure to write names the graph view and the
  directory, as a failure to write any output names its own (cli-spec §5.3).
- **An earlier view is replaced, never merged.** Every file of the earlier view goes, those this
  run does not write included, so the view never mixes two runs.
- **A run without `--graph` leaves an earlier view as it was.** The view is something a caller
  asks for, and a scan run to refresh the IR is not a request to remove what an earlier run was
  asked to write. The page names the run that wrote it (its title) and when (its footer).
- **A run that asks for a view and stops before writing it** treats the earlier view as it treats
  its other outputs. `aburi scan` leaves it as it was (cli-spec §5.3). `aburi diff --graph` removes
  it before it starts, with its earlier report, so that no caller reads another diff's view beside
  this run's exit code (cli-spec §6.4).
- **The format flags do not touch it.** `--format` chooses which of the IR and the Markdown a run
  writes, and the view is written beside either, from the IR the run holds in memory.

## 3. Opening it

The page opens from disk, by its path: no server, no port, no network. That rules out `fetch`,
which browsers refuse to `file:` pages, and leaves the `<script src>` element, which they allow
for a file beside the page. So each data file is a script that hands its document to the viewer,
`aburiGraph({...});`, and the viewer loads one by adding a script element.

A data file holds one call with one JSON document and nothing else. The viewer defines
`aburiGraph` once, so that no later script can replace it. `graphDocumentOf` in `@aburi/graph-view`
reads a data file back into its document, and refuses one that does more than that.

## 4. Chunks

A large IR does not load at once: `cal-com`'s is 47 MiB. The Symbols are written in chunks, and a
view loads only the chunks it shows.

- A chunk holds whole files, and every file of a chunk belongs to one Component, or to none. The
  files of a Component, in path order, fill a chunk until the next file would take it past
  2,000 Symbols; a file that alone holds more is a chunk by itself.
- `workspace.js` names each file's chunk, and each Component's. A Symbol's id names its file
  (`<lang>:<file>#<name>`), so the view of a Symbol loads the one chunk that holds it.
- A chunk that fails to load is reported in place of what it would have shown, and is loaded
  again the next time a view asks for it.
- `index.js`, every id, loads the first time the search box is used.

Aburi's own 13,200 Symbols make 41 chunks and 14 MB; opening a Component of a few hundred Symbols
loads one chunk of a few hundred kilobytes.

## 5. Views

Every view has an address of its own in the page's fragment, so a view can be linked, reloaded and
reached with the browser's back button.

| Address | View |
|---|---|
| `#/` | The Component graph |
| `#/component/<n>` | The `n`th Component of the IR |
| `#/unassigned` | The Symbols no Component holds |
| `#/symbol/<id>` | One Symbol, the id URI-encoded |
| `#/changes`, `#/changes/<slice>` | What the diff changed, scrolled to a Slice |

An address the viewer cannot read shows the Component graph.

### 5.1 The Component graph

Each Component is a node with its name, its Symbol count, how many of them changed and the effects its
Symbols perform most often. Each Component sits above the Components it depends on, in layers, with
the order in each layer chosen to cross as few edges as it can. An edge that would close a cycle
points up. An edge that a longer path already implies is not drawn, and the caption says how many
were left out: a package that depends on many usually depends on their dependencies too, and
drawing those edges hides the structure behind them. An edge that lies on a cycle is kept, since
the only other path to its target runs back through its source. A Component no dependency joins
sits in rows beneath the drawing. Past 400 Components the drawing is left out, and the table
below lists them all.

The table lists every Component with its roots, languages and frameworks, its Symbol count, the
number of changed Symbols, the effects its Symbols perform themselves with how many do, and every
Component it depends on, implied or not. A last row holds the Symbols no Component holds, when there
are any.

### 5.2 A Component

The Component's roots, languages and frameworks; the Components it depends on and those that
depend on it, each with how the dependencies run (`import`, `call`, …) and the effects they carry;
the effects its Symbols perform; its **boundaries**, the Symbols a route, a handler or a job enters
by, each with every effect it reaches; and its Symbols, grouped by file in path order and by line
within a file. A Symbol's row names its kind, its lines, its status in the diff, `dropped` with the
reason, its boundaries and the effects it performs itself. Up to 300 Symbols every file starts open;
past that a file's rows are drawn when it is opened. Over a diff, a checkbox narrows the list to the
changed Symbols.

### 5.3 A Symbol

Its kind, visibility, lines and Component; `dropped` and why; its boundaries. Over a diff, its
status, the summary and the `diff` lines the report's entry for it gives, and the Slice it is in
with the Slice's other members.

**Effects.** Each effect with its target and confidence. One the Symbol performs itself names the
line. One it reaches through its callees names them, and **Trace** follows each callee's own entry
for the same effect and target, down to the Symbols that perform it, as a tree: from `POST /orders`
to the `prisma.order.create` behind it. A Symbol is followed once in a trace: propagation inside a
set of Symbols that call each other records each as reaching the effect through the others, and the
trace marks the step that returns to one it has already followed and goes no further. A trace
follows at most 200 Symbols.

**Callers and calls.** Every Symbol whose calls resolve to this one, with the lines it calls from,
and every call this one makes: to the Symbol it resolved to, or by its target where it resolved to
none. Each caller opens onto its own callers, and each callee onto its own calls, a level at a
time. A Symbol that is already above in the tree is marked recursive and does not open. A list
longer than 200 shows the first 200 and a button for the rest.

A Symbol the diff removed is shown from the diff: its kind, where the base declared it, and the
report's entry for it. An id the view holds no Symbol for says so.

### 5.4 Changes

The diff's counts by status, the changed Symbols each Component holds, every Slice with each
member's status, and the removed Symbols. A view of a scan has no diff, and says so here.

### 5.5 Search

The search box finds a Symbol by its name: first the Symbols the text names exactly, then those
whose name starts with it, then those whose qualified name starts with it, then those whose
qualified name holds it, then those whose file does, ignoring case and listing shorter names first
within each. It lists 50; the arrow keys move through them and Enter opens one. `/` puts the cursor
in the box from anywhere on the page.

## 6. The diff overlay

The view of a diff is the view of its head with the diff's verdicts laid over it. Each change the
head holds a Symbol for (`added`, `changed`, `moved`, `moved+changed`, `dropped-toggled`, and
`unknown` where the head side was read) is attached to that Symbol; `removed`, and `unknown` where
only the base holds it, are listed apart, since no chunk holds them. A change's summary and `diff`
lines are those `diff.md`'s entry for it gives ([`markdown-projection.md`](./markdown-projection.md)
§6.2), so the view and the report never describe one change two ways.

## 7. Safety

Every name the view shows comes from the code scanned. The viewer puts names on the page as text
and never as markup, and the page's title, the only text written into the HTML, is escaped. The
page loads nothing from outside the directory, so a view of private code can be opened, attached to
a CI run or mailed without sending a name anywhere.

## 8. Properties

| # | Case | Expected |
|---|---|---|
| GV1 | A scan of two Components and a script no Component holds | `index.html`, `workspace.js`, `index.js` and a chunk for each Component's files and one for the script's |
| GV2 | Files of 990, 1,000, 1,000 and 2,005 Symbols in one set | Chunks of 1,990, 1,000 and 2,005 |
| GV3 | A Symbol two others call, one of them twice | Two callers, the one that calls twice with both lines; a call resolved to nothing listed by target among the caller's calls |
| GV4 | Two dependencies between the same Components, one within a Component, one from a Symbol | One edge with both kinds and the effect carried |
| GV5 | Edges `a → b → c` and `a → c` | `a → c` not drawn, and the caption counting one |
| GV6 | A route reaching a write through a service and a repository | Trace: route, service, repository, `performs it at L30` |
| GV7 | Symbols that reach an effect through each other | The trace ends at the Symbol it returns to |
| GV8 | A diff with a changed, an added and a removed Symbol | The changed and the added marked in their chunks with their Slice; the removed listed in `workspace.js` and in no chunk |
| GV9 | A Component whose name is markup; a ref whose name is markup | Shown as text; escaped in the page's title |
| GV10 | A chunk that fails to load | `data/chunks/<n>.js could not be loaded.` where the Symbols would be, and the chunk asked for again by the next view |
| GV11 | `--graph` twice, the first view holding a chunk the second does not write | Only the second view's chunks |
| GV12 | `--graph`, then a scan without it; `aburi diff --graph` that stops before it compares | The first view as it was; no view |
| GV13 | A file that cannot be written into the view; an error thrown while the files are made | A write error naming the graph view, the earlier view as it was, and no staging directory; the thrown error as it was, the same |

## 9. Design Decisions

### 9.1 Why static files, not a served UI

A page that opens from disk needs nothing running. It can be attached to a CI run and opened by a
reviewer who never installed Aburi, and it serves no port that another process on the machine
could reach. A served UI would add a process, a lifetime and a way to stop it, for answers the IR
already holds. `aburi serve` is a server because an editor asks it questions as the code changes;
the graph view answers for one run.

### 9.2 Why a flag, not a format

`--format` chooses between the two documents every run can write, the IR and its Markdown. The view
is a third, which a run writes beside either when asked, and a flag that adds it leaves `--format`
meaning what it has meant.

### 9.3 Why chunks of files, not of Symbols

A Symbol's id names its file, so the view finds a Symbol's chunk from its id alone, with no index
loaded. Grouping a Component's files keeps the view of a Component to the chunks it fills.

### 9.4 Why no drawing of the Symbol graph

Even a small workspace holds thousands of Symbols, and a drawing of them all shows none. The view
draws the Component graph, which stays small enough to read, and shows a Symbol's neighbourhood as
trees that open a level at a time.
