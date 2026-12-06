---
"@aburi/effects-fetch": minor
"@aburi/cli": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
---

New package `@aburi/effects-fetch` classifies a request made through the Fetch API as `network.http` at `high`: the global `fetch(…)`, the same through `globalThis`, `window`, `self` or `global` where nothing around the call declares that name, `undici`'s `fetch` and `request`, and the `node-fetch` and `cross-fetch` default exports, through any import of them and through a workspace module that re-exports them. `derivedBy` is `effects-plugin:fetch:<METHOD>:<url>`: the URL from a string literal, or a template's text with each substitution read as `*` (`/api/invoices/*`), and the method from a literal `method` in an object-literal init, `GET` when none is stated, and `*` wherever the source does not say. A function that wraps `fetch` carries the effect to its callers by propagation. `aburi init` now writes `effects-fetch` for a workspace that depends on `undici`, `node-fetch` or `cross-fetch`.

`CallCandidate` gains `templateArgs`, a template literal argument's text around its substitutions, and `objectArgs`, an object literal argument's members with each literal value, each left out of a call none of whose arguments it describes; `@aburi/lang-typescript` fills both. `@aburi/core` exports `readTemplatePieces`, which reads the first from a template node.
