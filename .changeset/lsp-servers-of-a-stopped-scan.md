---
"@aburi/core": minor
"@aburi/cli": minor
---

A scan that is stopped leaves no language server running. When `aburi serve` was told to exit, or `aburi diff` gave up on a side, in the middle of LSP enrichment, the scan's thread was ended before it could shut its server down, and a server that does not exit when its stdin closes outlived the run. The thread now shuts the server down first, without waiting for the answers it still owes, and whatever is left running once the thread has ended is killed.

`scan` and `runScan` take `onLspServerProcess`, told of each language server's process as it starts and once it has ended. An aborted `signal` ends enrichment at once rather than before the next file.
