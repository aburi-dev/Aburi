---
"@aburi/core": patch
"@aburi/lang-python": patch
---

An import written inside a function hides what its module declares under the same name. In Python, `load(f)` below a function's own `from json import load` resolved to a `def load` of the module, and `dumps(value)` in a `def dumps` that writes `from json import dumps` resolved to `dumps` itself, so the caller took the declaration's effects or joined a recursion that is not there. Such a call now resolves through the import alone: to the declaration it reaches in the workspace; to nothing, counted `external`, for a package's export; or to nothing, counted `no-match`, where the workspace module it names holds no such declaration. Such a caller loses the edge and the effects it took, so comparing an IR scanned before this release with one scanned after reports it changed once.

A type's name is read where it is written. `codec.load()` beside a parameter `codec: Codec` still reaches the module's `Codec` where the function's body imports another, and beside `codec = Codec()` in that body it reaches nothing, where it reached the module's.
