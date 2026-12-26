---
"@aburi/markdown-projection": patch
---

`workspace.md` counts the files a scan could not analyse as `3 not analysed`, in the **Symbols** line and under Files not analysed. It said they `produced no Symbols`, which is also true of a file that was read and declares nothing, and those are not in the count.
