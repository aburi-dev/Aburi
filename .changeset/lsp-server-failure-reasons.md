---
"@aburi/core": minor
"@aburi/cli": patch
---

The warning that a language falls back to the untyped tier says why, as `aburi doctor` does: the command, where it was looked for, the server's exit code and the first line of its stderr. A missing command was reported as `server not available`, and a server that exits at once as `enrichment for ts threw (Connection is disposed.)`.

A server that exits in the middle of a scan disables its language at the file it was lost at, with one warning, rather than after four more files that each warned of a failed `didOpen`.
