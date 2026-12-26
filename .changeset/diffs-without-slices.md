---
"@aburi/types": minor
"@aburi/diff": patch
"@aburi/markdown-projection": patch
"@aburi/graph-view": patch
"@aburi/cli": patch
"@aburi/mcp": patch
---

A diff written before Slices were recorded validates against `aburi.diff.v1.json` again, and the report, the graph view, `aburi serve` and the MCP server read one. The schema required `slices`, which releases before 0.2.0 never wrote. `DiffResult.slices` of `@aburi/types` is optional, and `buildDiff` still always writes it.
