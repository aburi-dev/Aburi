---
"@aburi/plugin-registry": minor
"@aburi/effects-axios": patch
"@aburi/effects-typeorm": patch
---

`@aburi/plugin-registry/plugin-input` exports `exportedNamesOf`, which reads a package path past CommonJS's module object (`["default", "Queue"]` as `["Queue"]`), and `headMayBeImported`, which tells whether a call's leading name can be one an import binds. `effects-axios` and `effects-typeorm` read their receivers through them, as they did before.
