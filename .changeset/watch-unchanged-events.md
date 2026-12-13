---
"@aburi/cli": patch
---

`aburi watch` no longer starts a scan for an event that leaves a file's size, modification time and inode as they were. Such events came from an access time that moved and, on macOS, from the files written just before the watch began, which the first scan had already read.
