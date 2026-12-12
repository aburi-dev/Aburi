---
"@aburi/cli": minor
"@aburi/mcp": minor
---

`aburi explain` takes a glob: an argument holding `*` or `?` that is not a Symbol id or a file path answers with every Symbol whose whole qualified name it spells, `*` standing for any run of characters and `?` for one, case-sensitively. `aburi explain '*Service.create*'` prints `InvoiceService.createInvoice` and `OrderService.create` one after another, separated by `---`, and exits 0, where a substring that several Symbols hold still lists them and exits 2. A glob nothing matches is `No matches`, exit 1, as a substring is. The MCP server's `explain` tool says it takes one too.
