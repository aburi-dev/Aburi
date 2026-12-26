---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/graph-view": minor
"@aburi/cli": minor
---

A file the parser could not read all of is named in the IR and in the diff. Code under a syntax error is in no Symbol, so a change there moved nothing, and only a line on stderr said that a file had errors. The IR now lists each such file in `stats.partlyReadFiles`, with how many errors it holds, the line of the first and a hash of its text, and `workspace.md` lists them under **Files read in part**. `diff.json` names in `partlyRead` those that are not known to be the same in both revisions, and the report lists them under **🧩 Partly read** with the line the reading first broke at, or why a side skipped the file. A file with errors that a change does not touch, or only moves, is left out.

`aburi diff` names those files in its warning about parse errors, `--base` / `--head` included, where it used to count them and could say nothing of two stored IRs. Against an IR stored before this release `partlyRead` is empty, and the warning says which files it could not compare.
