# @aburi/graph-view

## 0.3.0

### Minor Changes

- 4f5cd5f: A file the parser could not read all of is named in the IR and in the diff. Code under a syntax error is in no Symbol, so a change there moved nothing, and only a line on stderr said that a file had errors. The IR now lists each such file in `stats.partlyReadFiles`, with how many errors it holds, the line of the first and a hash of its text, and `workspace.md` lists them under **Files read in part**. `diff.json` names in `partlyRead` those that are not known to be the same in both revisions, and the report lists them under **🧩 Partly read** with the line the reading first broke at, or why a side skipped the file. A file with errors that a change does not touch, or only moves, is left out.
  
  `aburi diff` names those files in its warning about parse errors, `--base` / `--head` included, where it used to count them and could say nothing of two stored IRs. Against an IR stored before this release `partlyRead` is empty, and the warning says which files it could not compare.
- 4cc584c: `diff.md` says what an edit outside the API, rules, effects and middleware did. Such an edit was listed under **Syntax-only changes** by its name alone, in a fold at the bottom of the report, so a `requireUser()` taken out of a body or a `deleteMany({ where: { id } })` turned into `deleteMany({})` read as a reformat, which moves no fingerprint and was never there. The section is now **📝 Other code changes**, above Dependency changes:
  
  - a symbol that gained or lost a call, or whose call resolves elsewhere, has an entry outside the fold, with its callers and entry points, and a row in the Overview
  - the others keep to the fold, each with the lines of source that differ (`- source …  base L3` / `+ source …  L2`, twelve at most), or, for a class whose methods have entries of their own, a word that nothing else changed
  - a symbol whose logic changed only by a rename is listed here instead of under Rename-only changes when it gained or lost a call besides, or when its source shows another edit
  - under `--max-bytes` the fold gives way first, and an entry cut to its name still says which calls went and came
  
  An API, logic or type change whose entry said `syntax fingerprint changed; no field-level detail was recorded` shows those lines too, and so do its annotation, the graph view and the hover of `aburi serve`. The Slice View, and the comment beside a call to such a symbol, read `other code changed` where they read `syntax only`.
  
  The lines come from the two revisions, so `aburi diff --base <ir.json> --head <ir.json>` and `aburi watch` show the calls and the names. `projectDiff`, `projectDiffAnnotations`, `projectSymbolChanges` and `projectGraph` take the lines as `changedSource`, which `changedSourceReader` of `@aburi/diff` makes from the two texts of each file.
  
  In `diff.json`, a call through a renamed parameter or class field (`repo.save()` that became `store.save()`) is no longer in `delta.calls` as one call lost and one gained, as a call to a renamed function already was not.
  
  `--fail-on logic-changed` still does not count these changes.

### Patch Changes

- Updated dependencies: `@aburi/markdown-projection@0.11.0`, `@aburi/types@0.13.0`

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
