---
"@aburi/lang-typescript": patch
"@aburi/lang-python": patch
---

`@aburi/lang-typescript` and `@aburi/lang-python` load their grammars, report syntax errors and spell canonical text through the code they now share with `@aburi/lang-go`, bundled into each build: what they read is unchanged, and they depend on nothing new.
