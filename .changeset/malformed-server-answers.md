---
"@aburi/core": patch
---

A language server's answer that cannot be read costs the request it answers, at once, and nothing more.

- An answer that is no JSON, such as a body cut short, fails its request as `parse-error` and counts in `requestsFailed`. It used to be dropped, so each such request waited out `requestTimeoutMs` and counted as a timeout, and a garbled answer to `initialize` held the scan for `initializeTimeoutMs`.
- A `documentSymbol` answer that is no list fails that request, and an entry with no usable range is passed over. Either used to throw, which disabled LSP enrichment for the whole language with a warning like `e is not iterable`.
