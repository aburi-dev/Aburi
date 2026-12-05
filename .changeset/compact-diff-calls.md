---
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

`diff.md` writes a Symbol's calls on one line. A delta's `calls added` and `calls removed` are one row each, and an Added, Removed or Unknown entry ends with one `**Calls**:` line: each target once, in the order of its first call, `×N` after one called N times, and no line numbers, which the source diff beside the report already shows. `calls modified` keeps a row per call with its line and what it resolves to, and the component pages and `aburi explain` keep their lines. Dependency changes writes the edges between two Symbols once per pair of files and `via`, `` `src/a.ts` → `src/b.ts` (via `call`): `caller` → `callee`, `other` ``, or ``within `src/a.ts` `` for a file calling itself, each caller on a row of its own beneath the files when there are several; a file's calls within itself come first, then the files it reaches, and the edges with a Component end last. The Test files fold does the same under its count of edges. On one of Aburi's own pull requests the report went from 1,262 lines and 57 KB to 1,064 lines and 48 KB. `renderSymbolBlock` takes `calls: "inline"` for the one-line form.
