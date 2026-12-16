---
"@aburi/cli": patch
---

`aburi watch` no longer starts a scan for an event that leaves a file's size, modification time and inode as they were: one that changes a file's access time or mode alone, on Windows from the first event the watch sees for a file, and one macOS reports for the files written just before the watch began, which the first scan had already read. Removing a file still always starts one. When a config edit changes what the watch covers, the watch now watches the new paths before the scan that edit starts reads them, so a save made while that scan runs starts the next one.
