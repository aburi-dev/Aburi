---
"@aburi/effects-fetch": minor
"@aburi/cli": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
---

New package `@aburi/effects-fetch` classifies a request made through the Fetch API as `network.http` at `high`: the global `fetch(…)`, the same through `globalThis`, `window`, `self` or `global` where nothing around the call declares that name, `undici`'s `fetch` and `request`, and the `node-fetch` and `cross-fetch` default exports. It follows them through a named, default or namespace import, through what `require` binds, and through a workspace module that re-exports them by name, renamed or whole; a namespace import of such a module and its `export * from` a package are not followed. `derivedBy` is `effects-plugin:fetch:<METHOD>:<url>`: the URL from a string literal, or a template's text with each run of substitutions read as `*` (`/api/invoices/*`), and the method from a string `method` in an object-literal init, `GET` when none is stated (`PUT` for undici's `request` with a `body`), and `*` wherever the source does not say. A function that wraps `fetch` carries the effect to its callers by propagation. `aburi init` now writes `effects-fetch` for a workspace that depends on `undici`, `node-fetch` or `cross-fetch`.

`CallCandidate` gains `templateArgs`, a template literal argument's text around its substitutions, and `objectArgs`, an object literal argument's members with each string value, each left out of a call none of whose arguments it describes; `@aburi/lang-typescript` fills both, and now reads `literalArgs` through the wrappers that keep a value (`"/a" as string`). `ImportEdge` gains `originNames`, which the scan sets beside `origins` for a name a re-export renames on its way out of a package. `@aburi/core` exports `readTemplatePieces`, which reads the first from a template node.
