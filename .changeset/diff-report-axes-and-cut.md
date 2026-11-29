---
"@aburi/markdown-projection": minor
"@aburi/cli": patch
"@aburi/github-action": patch
---

`diff.md` says which fingerprint moved when nothing it shows explains it. Each row now explains only the axes whose fingerprint reads what it records, and each flagged axis no row explains gets its own `- <axis> fingerprint changed; no field-level detail was recorded`. A logic row beside an API change no row records no longer hides the API one, and a decorator, visibility, return type, `async`, type parameter or name row beside a body edit no longer hides the syntax one: of those, only a parameter is in the syntax fingerprint. An effect row explains logic only where the effect targets logic reads differ, and a `calls modified` row, which says only what a call resolves to, explains nothing. A Symbol whose `kind` or `extKind` changed gets a row for each (``- kind: `function` → `class` ``, ``- extKind: `framework:react:component` → none``).

Under `--max-bytes`, a section of whole Symbols too long to fit even as names is no longer omitted outright: after every other section is placed, it lists as many of its names as the room left holds, in order, under a line saying how many of how many, and ends with `- … and N more`, and the note says it was cut short. A full list below it gives way to its names-only form, as below a names-only section. A diff removing 1,200 functions now names most of them in a 65507-byte comment, where it named none.
