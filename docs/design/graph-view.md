# Graph View

The contract of the graph view that `aburi scan --graph`, `aburi watch --graph` and `aburi diff --graph` write: a set of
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

`--graph` on `aburi scan`, `aburi watch` and `aburi diff` writes the view into `graph/` under the output
directory, after the run's other outputs, and prints the path of its page as one more `→` line
(`--quiet` leaves the line out, as it does the others). `aburi scan --graph` writes the view of the IR
it scanned, and `aburi watch --graph` does for each of its scans. `aburi diff --graph` writes the view of the head's IR with the diff laid over it (§6),
whichever form named the two sides: refs, or `--base` and `--head` files.

| File | What it holds |
|---|---|
| `graph/index.html` | The page: the layout and the styles, and no data |
| `graph/viewer.js` | The viewer, one script with no imports |
| `graph/data/workspace.js` | The Components, the edges between them, every file's chunk, how many files the scan gave up on, and the diff's counts, Slices and the Symbols the head holds none of |
| `graph/data/index.js` | Every Symbol id, for the search box |
| `graph/data/chunks/<n>.js` | The Symbols of a group of files (§4) |

- **Only a view Aburi wrote is replaced.** `graph/` may be the caller's: a directory of the
  workspace's source when the output directory is the workspace itself, or a page of their own.
  A `graph/` is a view Aburi wrote when it is a directory whose `index.html` is a file that carries
  the page's `<meta name="generator" content="aburi">` in its first 4 KiB; a `graph/` that is
  missing, or an empty directory, is no view. Anything else (a directory with no such page, a
  page without the marker, a file) is refused before the run changes anything: an input error
  (exit 2) that names the path and says to move it or point `--output-dir` or `output.dir`
  elsewhere. `aburi diff --graph` checks before it removes its earlier report (cli-spec §6.4).
- **The view is written whole.** Its files go into a staging directory beside `graph/`,
  `.graph.<random>.partial`. Once every file is written, the earlier `graph/` is renamed aside
  under another staging name, the new directory is renamed to `graph/`, and the earlier one is
  removed. If the new directory cannot be renamed in, the earlier one is renamed back, so a run
  that fails at any step leaves the earlier view as it was and no staging directory. If the earlier
  view cannot be removed once the new one is in place, the run warns, naming where it was moved
  aside, and goes on: the view it was asked for is written. A failure to write names the graph view
  and the directory, as a failure to write any output names its own (cli-spec §5.3). An error
  while the view's files are made, or while the viewer's script is read from the installed
  package, is a bug in Aburi (exit 1) and names the graph view, as a page that fails to render does.
- **An earlier view is replaced, never merged.** Every file of the earlier view goes, those this
  run does not write included, so the view never mixes two runs.
- **A run without `--graph` leaves an earlier view as it was.** The view is something a caller
  asks for, and a scan run to refresh the IR is not a request to remove what an earlier run was
  asked to write. The page names the run that wrote it (its title) and when (its footer, from the
  clock when the view is written; `--no-timestamp` is about `aburi-vocab-discovered.json` alone,
  and the view is never the same twice anyway, since each run names itself with a fresh id, §3).
- **A scan reads no view as source.** The view is scripts, and an output directory inside the
  workspace that no `.gitignore` covers (a custom `output.dir`, or an `.aburi` the run did not
  create) would put them in the next scan's discovery: a diff with no source change would report
  `viewer.js` and every chunk as added. The view need not be this run's: an earlier run's
  `--output-dir`, an `output.dir` the config has moved since, or a step that published the view
  under another name leaves one elsewhere. So every scan passes over each staging directory and
  each view Aburi wrote wherever the walk meets it below the workspace root, as if `ignore` named
  it: `aburi scan`, each scan of `aburi watch` and `aburi serve`, both scans of a ref diff, the
  components `aburi doctor` resolves, and the language census `aburi init` takes. Here a view is
  told by what the directory lists, whatever its name: a `viewer.js` beside an `index.html` that
  carries the marker above. A directory that is not Aburi's is scanned as the source it is, a
  `graph/` included. So is one whose `index.html` cannot be read, with one warning for the run that
  names the page and the reason: no language reads the page, so nothing else would say why a view's
  scripts were taken for source. `aburi watch` and `aburi serve` count no write to the view and its
  staging directories under the output directory as a change.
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

The page holds one script, `viewer.js`, and the viewer loads `data/workspace.js` first. Either
failing leaves no blank page: a `viewer.js` that cannot be loaded puts
`viewer.js could not be loaded.` where the view would be, and a `data/workspace.js` that cannot be
loaded puts `data/workspace.js could not be loaded.` there, so a page attached somewhere without the
files beside it says what is missing.

A data file holds one call with one JSON document and nothing else. The viewer defines
`aburiGraph` once, so that no later script can replace it. `graphDocumentOf` in `@aburi/graph-view`
reads a data file back into its document, and refuses one that does more than that, or whose
document is not an object of a kind the viewer reads (`workspace`, `chunk`, `index`).

Every document names the run that wrote it with one id. A page left open while `--graph` runs
again holds the earlier `workspace.js`, and the chunks it loads next are the later run's, whose
file indexes would resolve against the earlier file list. So the viewer refuses a chunk or the id
index whose run is not its workspace's, says
`The view was written again since this page opened it: reload the page.` where it would have
shown it, and asks for it again the next time a view does.

## 4. Chunks

A large IR does not load at once: `cal-com`'s is 47 MiB. The Symbols are written in chunks, and a
view loads only the chunks it shows.

- A chunk holds whole files, and every file of a chunk belongs to one Component, or to none. The
  files of a Component, in path order, fill a chunk until the next file would take it past
  2,000 Symbols; a file that alone holds more is a chunk by itself.
- `workspace.js` names each file's chunk, and each Component's. A Symbol's id names its file
  (`<lang>:<file>#<name>`), so the view of a Symbol loads the one chunk that holds it. The callers
  and callees it lists load nothing until one is opened: each entry records how many callers, or
  calls, opening it shows, so the view knows which can open without their chunks.
- A chunk that fails to load is reported in place of what it would have shown, and is loaded
  again the next time a view asks for it.
- `index.js`, every id, loads the first time the search box is used.

Aburi's own 15,200 Symbols make 43 chunks and 14 MB; opening a Component of a few hundred Symbols
loads one chunk of a hundred kilobytes or so.

## 5. Views

Every view has an address of its own in the page's fragment, so a view can be linked, reloaded and
reached with the browser's back button.

| Address | View |
|---|---|
| `#/` | The Component graph |
| `#/component/<id>` | The Component whose id is `id`, URI-encoded |
| `#/unassigned` | The Symbols no Component holds |
| `#/symbol/<id>` | One Symbol, the id URI-encoded |
| `#/changes`, `#/changes/<slice>` | What the diff changed, scrolled to a Slice |

An address the viewer cannot read shows the Component graph. A Component is addressed by its id,
not its place in the IR, so a saved link opens the same Component after others are added or
removed.

### 5.1 The Component graph

An edge joins two Components when the IR records a dependency of one on the other, when a Symbol
of one calls a Symbol of the other (`call`), or when a Symbol of one reaches an effect through a
callee in the other (the effect goes on the edge): a scan records Component dependencies as
imports alone, and the calls and effects are the Symbol edges rolled up to their Components. Each
ordered pair is one edge, with every kind and effect that joins it.

Each Component is a node with its name, its Symbol count, how many of them changed and the effects its
Symbols perform most often; both counts are over every Symbol it holds, dropped ones included. Each
Component sits above the Components it depends on, in layers, with the order in each layer chosen
to cross as few edges as it can. An edge that would close a cycle points up. An edge that a longer
path already implies is not drawn, and the caption says how many were left out: a package that
depends on many usually depends on their dependencies too, and drawing those edges hides the
structure behind them. The edges are judged one at a time, each against the edges still drawn, so
two edges never go on each other's account and every Component still reaches what it reached:
of `a → b` and `a → c` into the cycle `b → c → b`, one stays. The path may not pass through the
edge's source, so an edge whose only other path runs back through its source is kept. A Component no
dependency joins sits in rows beneath the drawing. Past 400 Components the drawing is left out, and
the table below lists them all. The line above the drawing counts the files the scan gave up on,
which `workspace.md` names, since their Symbols are in no view.

The table lists every Component with its roots, languages and frameworks, its Symbol count, the
number of changed Symbols, the effects its Symbols perform themselves with how many do, and every
Component it depends on, implied or not. A last row holds the Symbols no Component holds, when there
are any.

### 5.2 A Component

The Component's roots, languages and frameworks; the Components it depends on and those that
depend on it, each with how the dependencies run (`import`, `call`, …) and the effects they carry;
the effects its Symbols perform; its **boundaries**, the Symbols a route, a handler or a job enters
by, each with every effect it reaches; and its Symbols, grouped by file in path order and by line
within a file. Each of its chunks loads on its own account: one that fails is reported above the
Symbols, and those of the chunks that loaded are listed. A Symbol's row names its kind, its lines, its status in the diff, `dropped` with the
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
follows at most 200 Symbols, and a step past them says it was not followed, so a cut trace never
reads as a complete one.

**Callers and calls.** Every Symbol whose calls resolve to this one, with the lines it calls from,
and every call this one makes: to the Symbol it resolved to, or by its target where it resolved to
none. Each caller opens onto its own callers, and each callee onto its own calls, a level at a
time, its chunk loaded when it is first opened (§4). A Symbol that is already above in the tree is
marked recursive and does not open. A list
longer than 200 shows the first 200 and a button for the rest.

A Symbol the head holds none of is shown from the diff: its kind, where the base declared it, and
the report's entry for it, then why the head has none. One the diff removed says the head holds no
such Symbol; one whose status is `unknown` says the head's scan did not read its file, since the
diff cannot say whether it is still there. A Symbol that moved names where the base declared it.
An id the view holds no Symbol for says so.

### 5.4 Changes

The diff's counts by status, how many files neither scan read (they are left out of the
comparison, and `diff.md` names them), how many files `partlyRead[]` names, of which only part
was read (`diff.md` names those too), the changed Symbols each Component holds, every Slice with
each member's status, the removed Symbols, and apart from them, each with its status, the Symbols
whose file the head's scan did not read. A view of a scan has no diff, and says so here.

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
only the base holds it, are listed apart, since no chunk holds them. A `moved` or `moved+changed`
change carries the file and line the base declared the Symbol at. A change's summary and `diff`
lines are those `diff.md`'s entry for it gives ([`markdown-projection.md`](./markdown-projection.md)
§6.2), so the view and the report never describe one change two ways. The view of a diff over two
revisions so shows the lines of source its report does; over two IR files neither has any.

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
| GV4 | An import between two Components whose Symbols also call across it and reach an effect through the call, a dependency within a Component, and one from a Symbol; a Symbol calling into two other Components, reaching an effect through one, with no dependency recorded | One edge with `call` and `import` and the effect carried, and none for the other two; an edge `call` to each, the effect on the one it reaches it through |
| GV5 | Edges `a → b → c` and `a → c` | `a → c` not drawn, and the caption counting one |
| GV6 | A route reaching a write through a service and a repository | Trace: route, service, repository, `performs it at L30` |
| GV7 | Symbols that reach an effect through each other | The trace ends at the Symbol it returns to |
| GV8 | A diff with a changed, an added and a removed Symbol; one with a Symbol the head's scan did not read, two files neither read, one read in part, and a moved Symbol | The changed and the added marked in their chunks with their Slice; the removed listed in `workspace.js` and in no chunk. The unread one listed apart from the removed, with its status, and its page saying the head's scan did not read its file; `2 files neither scan read are left out of the comparison` and `1 file with parse errors was read only in part`; `Moved from <file>:L<line>` |
| GV8a | A diff whose base is the merge base `<base>...<head>` found | The title and the header name it `merge base of main (0123456)`, as the report's title does |
| GV9 | A Component whose name is markup; a ref whose name is markup | Shown as text; escaped in the page's title |
| GV10 | A chunk that fails to load; one of a Component's two chunks failing | `data/chunks/<n>.js could not be loaded.` where the Symbols would be, and the chunk asked for again by the next view; that message, and the other chunk's Symbols listed |
| GV11 | `--graph` twice, the first view holding a chunk the second does not write | Only the second view's chunks |
| GV12 | `--graph`, then a scan without it; `aburi diff --graph` that stops before it compares | The first view as it was; no view |
| GV13 | A file that cannot be written into the view; an error thrown while the files are made; the new view that cannot be renamed in; the earlier view that cannot be removed once it is | A write error naming the graph view, the earlier view as it was, and no staging directory; the thrown error as it was, the same; the earlier view renamed back, whole; a warning naming where the earlier one was moved aside, and the new view in place |
| GV14 | `--graph` where `graph/` holds the workspace's source, a page without the marker, or is a file, under `aburi scan` and `aburi diff` | Exit 2 naming the path before anything changes; the scan reads the files as source; the diff's earlier report kept |
| GV15 | The output directory inside the workspace, ignored by no `.gitignore`, holding a view and a staging directory; `aburi diff <ref>..HEAD` whose base revision holds a view | No scan reads either; `diff HEAD..HEAD` reports nothing; the base's view passed over too |
| GV16 | Edges `a → b`, `a → c`, `b → c`, `c → b` | One of `a`'s edges drawn; every Component reaches what it reached before the reduction |
| GV17 | The written page opened as a browser opens it, its scripts run; then without `viewer.js`, and without `data/workspace.js` | The Components drawn, and a Symbol's callers shown at its address; `viewer.js could not be loaded.`, and `data/workspace.js could not be loaded.` |
| GV18 | A chunk or the id index a later run wrote, loaded by a page holding the earlier `workspace.js` | Refused with the reload message, and asked for again by the next view |
| GV19 | A Symbol whose callers are in other chunks | Only the Symbol's own chunk loaded until a caller is opened, then that caller's |
| GV20 | A trace through more than 200 Symbols; a list of 205 callers | The 201st step says it was not followed; the first 200 listed and `Show 5 more` for the rest |
| GV21 | A scan that gave up on a file | The view counts it, and says `workspace.md` names it |
| GV22 | The projection throwing, or the viewer's script missing from the installed package | Exit 1, the error a bug in Aburi naming the graph view, and no view |
| GV23 | A view and a staging directory under an output directory an earlier run was given, at any depth; a view renamed; a directory of the workspace's own holding an `index.html` without the marker and a `viewer.js` | A scan with another output directory reads none of the first two, `diff HEAD..HEAD` reports nothing whether the commit holds the view or the working tree alone does, and neither a detected Component nor the config `aburi init` writes gains a language from it; the third is scanned as source |
| GV23a | An `index.html` that cannot be read beside a `viewer.js` | The directory is scanned as source, and one warning names the page and the reason |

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

### 9.4 Why the view refuses a `graph/` it did not write, and scans pass over one it did

The output directory can be any directory, the workspace itself included, so `graph/` there may
be the caller's. A component page is removed only once its name and first line say Aburi wrote it,
and a recursive removal needs at least as much: the marker in the page is what the view carries
that nothing else does. Refusing, rather than writing the view elsewhere, keeps the view's place
fixed for the links to it. Passing over the view in discovery, rather than writing an ignore rule
for it, needs nothing written outside the files Aburi owns, and holds for an output directory a
`.gitignore` does not cover. The pass-over is not part of the extraction cache's key: it changes
which files a scan reads, not what it extracts from one.

### 9.5 Why no drawing of the Symbol graph

Even a small workspace holds thousands of Symbols, and a drawing of them all shows none. The view
draws the Component graph, which stays small enough to read, and shows a Symbol's neighbourhood as
trees that open a level at a time.
