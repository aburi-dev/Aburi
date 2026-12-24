---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-typescript": minor
"@aburi/lang-python": minor
---

An edit to an overload is an API change. A caller compiles against a function's overloads and not against its implementation's signature, but the api axis read the implementation's alone, so adding, removing or retyping an overload was listed under Syntax-only changes and passed `--fail-on api-changed`.

A `Signature` now holds `overloads`, the other signatures the entity is declared with, in source order: the overloads of a TypeScript function, method or constructor, the ambient or abstract signatures beside the first, and Python's `@overload` stubs. The api fingerprint reads them, their order included, since a call takes the first one it matches. The diff's signature delta lists the overloads added and removed and says when they were reordered, the report writes them as `overload` lines, and `aburi explain`, `component.md` and the Added and Removed entries list them.

`overloads` is an optional field of both schemas, left out where nothing is overloaded. The `api` fingerprint of each overloaded function, method and constructor moves once; every other stays as it is.
