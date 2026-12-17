---
"@aburi/cli": minor
"@aburi/markdown-projection": minor
---

Add `aburi serve`, a language server for editors. Hovers show what `aburi explain` prints for the
Symbol under the cursor, what changed in it since a base revision (`--base`, `HEAD` by default)
and the Slice it is in, headed as the report heads it; a code lens names the effects each Symbol
reaches; the call hierarchy walks Aburi's call graph; and an Information diagnostic marks each
Symbol the change did more than reformat. It scans as `aburi diff <base>..HEAD` does when the
editor connects and on each save or watched-file change that reaches a file the scan reads or a
ref, every side on worker threads, and keeps the base's scan until its commit, the config or the
code that extracts changes. stdout carries the protocol alone.

`aburi diff` says a config or plugin of the working tree that fails to load as `aburi scan` does,
without loading the plugins again to tell, and a scan's report carries the identity of the code
that extracted it (`ScanReport.codeIdentity`).

`@aburi/markdown-projection` exports `projectSymbolChanges`, the summary and `diff` lines the
report gives each Symbol change, and `projectSliceTitles`, the heading the Slice View writes for
each Slice.
