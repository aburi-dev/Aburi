---
"@aburi/cli": minor
"@aburi/core": minor
---

Add `aburi watch`, which scans as `aburi scan` does and then scans again each time a file the scan reads changes, until a signal stops it. A batch of changes closes 200 ms after its first one and is named on stderr (`↻ 2 file(s) changed: src/a.ts, src/b.ts`); each scan prints, writes and removes what `aburi scan` would, and takes every unchanged file from the extraction cache. Changes the scan would not read start nothing: what `ignore`, the drop patterns and `.gitignore` exclude, and the files the scans write. A scan that fails is said and the watch goes on; a change to the config is followed, output directory included. `--diff` writes the changes since the scan before as `diff.md` / `diff.json` and prints their glyph line. Plugins load once, and a change to their code on disk ends the watch at exit 1, as a running process cannot load it again.

`@aburi/core` exports `workspaceFilter`, which says of one path at a time whether the scan's walk passes over it — the drop patterns, `.git`, and `.gitignore` while respected — as `discoverFiles` decides.
