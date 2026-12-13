---
"@aburi/cli": minor
"@aburi/core": minor
---

Add `aburi watch`, which scans as `aburi scan` does and then scans again each time a file in the workspace changes, until a signal stops it. A batch of changes closes 200 ms after its first one and is named on stderr (`↻ 2 file(s) changed: src/a.ts, src/b.ts`); each scan prints, writes and removes what `aburi scan` would, and, unless `--no-cache`, takes every unchanged file from the extraction cache. What the scan's walk passes over starts nothing — what `ignore`, the drop patterns, a nested checkout and `.gitignore` exclude — nor do the files the scans write; any other file does, a README included. A scan that fails is said and the watch goes on. A change to the config starts a scan wherever the file lies, one that failed to load included, and the output directory and `ignore` it sets are followed. `--diff` writes the changes since the scan before as `aburi diff` would, `diff.md` and `diff.json` as `--format` says, and prints their glyph line. Plugins load once: a change on disk to the code of any plugin the watch loaded ends it at exit 1, as a running process cannot load it again, and code that cannot be read to tell fails that scan alone.

`runCli` takes a `signal` that ends `aburi watch`. `@aburi/core` exports `workspaceFilter`, which says of one path at a time whether the scan's walk passes over it: the drop patterns, a `.git` directory, a directory below the root that is a checkout of its own, and `.gitignore` while respected, as the walk itself does.
