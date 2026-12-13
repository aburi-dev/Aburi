---
"@aburi/types": minor
"@aburi/plugin-registry": minor
"@aburi/core": minor
"@aburi/cli": minor
---

A framework plugin can now extend Component detection: `provides.frameworkDetection` maps an npm dependency to one of the plugin's own frameworks (`{ "dependency": "elysia", "framework": "elysia" }`), so a package that depends on it records the framework in `Component.frameworks[]` and keeps the plugin out of packages that record other frameworks. Aburi's own table is read first; a dependency it or another plugin already maps to a different framework is a startup error naming both. `aburi doctor` reads the same table: a plugin's declared dependency signals its framework, and a plugin whose frameworks all have one is reported unused when nothing depends on it.
