---
"@aburi/types": minor
"@aburi/cli": minor
"@aburi/markdown-projection": minor
"@aburi/graph-view": minor
---

The report of `aburi diff main...HEAD` is titled ``merge base of `main` (0123456)..`HEAD` `` rather than by forty digits nobody typed, and so is the graph view. `diff.json` keeps the full commit as `base.ref` and gains `base.mergeBaseOf`, the ref the merge base was taken with, absent from any other diff. `@aburi/markdown-projection` exports `diffSideName`, which writes a side's name.
