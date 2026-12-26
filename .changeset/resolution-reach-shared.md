---
"@aburi/core": patch
---

Resolving calls takes time in proportion to the workspace where many files import one barrel. To tell whether an unresolved call could reach the workspace, the resolver walked everything the barrel re-exports again for each importing file, and kept a copy for each: 4,000 files importing from a barrel of 4,000 `export *` lines took seven seconds and 390 MB. What a module re-exports is now walked once.
