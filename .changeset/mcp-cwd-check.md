---
"@aburi/mcp": patch
---

`aburi-mcp --cwd` checks its directory as `aburi --cwd` does. A directory it may not list or enter is refused as `cannot be read (EACCES)` rather than with the filesystem's whole message, one whose listing a Windows ACL denies is refused at startup rather than at the first run, and one the filesystem fails to answer for (`EIO`) exits 1 without the usage, not 2.
