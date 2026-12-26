---
"@aburi/types": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

`diff.md` says what an edit outside the API, rules, effects and middleware did. Such an edit was listed under **Syntax-only changes** by its name alone, in a fold at the bottom of the report, so a `requireUser()` taken out of a body or a `deleteMany({ where: { id } })` turned into `deleteMany({})` read as a reformat, which moves no fingerprint and was never there. The section is now **📝 Other code changes**, above Dependency changes:

- a symbol that gained or lost a call, or whose call resolves elsewhere, has an entry outside the fold, with its callers and entry points, and a row in the Overview
- the others keep to the fold, each with the lines of source that differ (`- source …  base L3` / `+ source …  L2`, twelve at most), or, for a class whose methods have entries of their own, a word that nothing else changed
- a symbol whose logic changed only by a rename is listed here instead of under Rename-only changes when it gained or lost a call besides

An API, logic or type change whose entry said `syntax fingerprint changed; no field-level detail was recorded` shows those lines too, and so does its annotation. The Slice View, and the comment beside a call to such a symbol, read `other code changed` where they read `syntax only`.

The lines come from the two revisions, so `aburi diff --base <ir.json> --head <ir.json>` and `aburi watch` show the calls and the names. `diff.json` is as it was. `projectDiff` and `projectDiffAnnotations` take the lines as `changedSource`, which `changedSourceReader` of `@aburi/diff` makes from the two texts of each file.

`--fail-on logic-changed` still does not count these changes.
