---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/markdown-projection": patch
---

An unresolved call to a name the caller itself declares, a parameter or a local, carries `local: true` in the IR, and the Slice View no longer marks it as a call that may reach another Slice. `warn("…")` in a function that destructures `warn` from its options was flagged beside every changed function named `warn`. The key is optional and absent everywhere else, and a call through a local receiver (`repo.save()`) carries none, since its method may still be a Symbol's.
