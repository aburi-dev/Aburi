---
"@aburi/cli": minor
---

`aburi --cwd <path>` runs any command as if it were started in `<path>`, written before the command or after it: the config is looked for from there, a relative path in another option or in `ABURI_CONFIG` resolves against it, and `aburi diff` reads that directory's git repository. A relative `<path>` resolves against the directory the process was started in, and one that does not exist, is not a directory, or cannot be entered exits 2 before anything is read or written (`--cwd /repo/pkgs/nope does not exist.`). A script or task runner no longer has to `cd` first.
