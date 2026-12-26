# @aburi/graph-view

## 0.2.0

### Minor Changes

- 6d56acb: The report of `aburi diff main...HEAD` is titled ``merge base of `main` (0123456)..`HEAD` `` rather than by forty digits nobody typed, and so is the graph view. `diff.json` keeps the full commit as `base.ref` and gains `base.mergeBaseOf`, the ref the merge base was taken with, absent from any other diff. `@aburi/markdown-projection` exports `diffSideName`, which writes a side's name.

### Patch Changes

- 32807e6: A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
- 827589c: The effect surface of `workspace.md` counts, for each effect, the Symbols that perform it themselves, as the graph view does. It counted every entry of every Symbol's `effects`, propagated ones included, so one `fetch` reached through two services and two routes read as `5` where the graph view of the same scan said `1`, and an effect at the bottom of a deep call chain ranked above one performed in many places. A Symbol that performs an effect at several calls counts once, and `components` lists the Components of the Symbols counted. `@aburi/markdown-projection` exports `ownEffectIds`, which both views count with.
- Updated dependencies: `@aburi/markdown-projection@0.10.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- a566cc7: Add the graph view. `aburi scan --graph` and `aburi diff --graph` write `graph/` into the output
  directory: static files a browser opens from disk, with no server and no network request. It draws
  the Component graph with the effects each Component's Symbols perform, its edges rolling up the
  calls and effects that cross from one Component into another, lists a Component's boundaries with
  every effect each reaches, walks a Symbol's callers and calls a level at a time, traces an effect
  from a route down to the code that performs it, and searches Symbols by name. The view of a diff
  marks each change on its Symbol with the lines `diff.md` gives it, says where a moved Symbol came
  from, and lists the Slices, the removed Symbols and, apart from them, those whose file the head's
  scan did not read. Symbols load a Component at a time, and a caller's only once it is opened, so a
  large workspace opens as fast as a small one.
  
  The view replaces only a `graph/` Aburi wrote: any other is refused with exit 2 before the run
  changes anything. A view is swapped in whole, and a failed swap puts the earlier one back. Every
  scan passes over a view Aburi wrote, so one in an output directory no `.gitignore` covers is never
  read as source.
  
  `@aburi/graph-view` is the new package that writes it. `@aburi/types` exports `headSymbolOf`, the
  Symbol a change leaves in the head. `@aburi/core`'s `scan` takes `passOver`, patterns that
  discovery passes over beside the config's `ignore` without entering the extraction cache's key.

### Patch Changes

- Updated dependencies: `@aburi/markdown-projection@0.9.0`, `@aburi/types@0.11.0`
