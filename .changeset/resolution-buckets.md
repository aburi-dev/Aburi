---
"@aburi/core": patch
---

Two kinds of unresolved call are counted in the right bucket, which the resolution rate is computed from. No edge changes.

- A call through a barrel that re-exports a workspace package whose manifest names only files the scan did not read is `no-match`, as one through a direct import of the package is. It was `external`, which the rate leaves out.
- Whether a call is `external` is read against the names of its own language. Adding a Python file that declares a `split` moved every TypeScript `text.split()` out of `external`.
