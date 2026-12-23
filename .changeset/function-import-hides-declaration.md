---
"@aburi/core": patch
---

An import written inside a function hides what its module declares under the same name. In Python, `load(f)` below a function's own `from json import load` resolved to a `def load` of the module, and `dumps(value)` in a `def dumps` that writes `from json import dumps` resolved to `dumps` itself, so the caller took the declaration's effects or joined a recursion that is not there. Such a call now resolves through the import alone: to the declaration it reaches in the workspace, or to nothing, counted `external`, for a package's. Edges and effects a stored IR holds on that declaration through such a caller go once.
