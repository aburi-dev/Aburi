---
"@aburi/lang-go": patch
"@aburi/lang-rust": patch
---

The README says what a configured `gopls` or `rust-analyzer` adds: the columns each declaration starts and ends at. It resolves no call, as the LSP enrichment asks a server only about `this.` and `super.` calls.
