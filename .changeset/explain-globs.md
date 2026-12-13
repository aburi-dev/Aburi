---
"@aburi/cli": minor
"@aburi/mcp": minor
---

`aburi explain` takes a glob: an argument holding `*` or `?` that is not a Symbol id or a file path answers with every Symbol whose whole qualified name it spells, `*` standing for any run of characters and `?` for one, case-sensitively. `aburi explain '*Service.create*'` prints `InvoiceService.createInvoice` and `OrderService.create` one after another, separated by `---`, and exits 0, where a substring that several Symbols hold still lists them and exits 2. A glob nothing matches is `No matches`, exit 1, as a substring is.

`aburi explain --max-bytes <n>` caps a file's or a glob's answer at n UTF-8 bytes, keeping whole Symbol pages in order under a first line saying how many are shown (`> ⚠ **The first 2 of 40 Symbols that match "*Service*" are shown**, …`); a single Symbol is never cut. `explain --help` now names the glob form.

Library surface: `ExplainOutcome` gains `kind: "glob"`, shaped like `kind: "file"`, and both carry `leftOut`, the number of Symbols `maxBytes` left out after the ones in `symbols`.

The MCP server's `explain` tool takes a glob too, and caps a file's or a glob's answer at `maxBytes`, 65536 unless given, so `*` cannot bring back the page of every Symbol in the workspace. A workspace CLI that does not know `explain --max-bytes` answers uncapped.
