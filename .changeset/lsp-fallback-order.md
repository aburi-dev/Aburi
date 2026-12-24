---
"@aburi/core": patch
---

With LSP enrichment on, a file falls back to the untyped tier for the same server answers at any `concurrency`. Failures were counted as they arrived, so a server that refuses some hovers at once and answers the others slowly had three refusals in a row at `concurrency: 8` and not at `1`: the file fell back, and after five such files the language was disabled for the run. Failures are counted in the order the calls are asked about now. `requestsIssued`, `requestsTimedOut` and `requestsFailed` stop at the request a file is given up on, so they do not depend on `concurrency` either.
