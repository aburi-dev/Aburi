---
"@aburi/lang-typescript": patch
---

Scans resolve each call's leading name faster, and write the same IR. The scopes a name is looked up in are walked once for each node and shared by every use beneath it, rather than once for each use: each step up costs a call into tree-sitter's Wasm that it answers by descending from the root. A call's head is looked up once instead of twice, and a function body's `var`s are gathered without reading the expressions under it. On a 4-processor machine a single-thread scan of express drops from 2.2 s to 1.5 s, of hono from 6.5 s to 4.6 s, and of Aburi's own repository from 10.4 s to 8.2 s, at the same peak memory.
