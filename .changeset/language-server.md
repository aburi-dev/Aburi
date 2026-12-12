---
"@aburi/cli": minor
"@aburi/markdown-projection": minor
---

Add `aburi serve`, a language server for editors. Hovers show what `aburi explain` prints for the
Symbol under the cursor, what changed in it since a base revision (`--base`, `HEAD` by default)
and its Slice; a code lens names the effects each Symbol reaches; the call hierarchy walks Aburi's
call graph; and an Information diagnostic marks each Symbol the change did more than reformat. It
scans as `aburi diff <base>..HEAD` does when the editor connects and on each save or watched-file
change, every side on worker threads, and stdout carries the protocol alone.

`@aburi/markdown-projection` exports `projectSymbolChanges`, the summary and `diff` lines the
report gives each Symbol change.
