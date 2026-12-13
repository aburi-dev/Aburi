---
"@aburi/cli": minor
---

`aburi --cwd <path>` runs any command as if it were started in `<path>`, written before the command or after it: the config is looked for from there, a relative path in another option or argument, or in `ABURI_CONFIG`, resolves against it, and `aburi diff` reads the git repository that directory is in. A relative `<path>` resolves against the directory the process was started in, and a link is followed as `cd` follows one. One that does not exist, is not a directory, or cannot be read or entered exits 2 before anything is read or written (`--cwd /repo/pkgs/nope does not exist.`, `--cwd /repo/locked cannot be read (EACCES).`), and one the filesystem fails to answer for (`EIO`) exits 1. A script or task runner no longer has to `cd` first.

`directoryFault(path)` is exported: what keeps a run from starting in a directory, as `--cwd` checks it.
