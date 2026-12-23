---
"@aburi/markdown-projection": minor
"@aburi/cli": patch
"@aburi/types": minor
---

`diff.md` lists the API changes of a TypeScript or JavaScript Symbol no other module can name apart from the rest. The `api` fingerprint reads any Symbol's signature, so an unexported helper's edited parameter or a `#private` method's return type stood under ⚠ API changes, which asks the reviewer to check every caller, and on many pull requests filled it. Such an entry is now under 🔧 Logic changes when its logic changed too, under 🧬 Type changes when its members did, and otherwise in a section of its own, 🔩 Internal API changes, after them. A `protected` member, a public member of an unexported class, a handler a framework calls, an unexported Symbol of a module that marks no export the scan reads, as a CommonJS one, and every Symbol of another language stay under API changes. An entry of the new section has a row in the Overview and none in `annotations.json`.

This change leaves `diff.json` and what `--fail-on` counts as they were. A projection without the head's Symbols (`projectDiff` with no `head`) lists every API change as before.

`@aburi/types` exports `isReachableByName`, whether code outside a Symbol's module can reach it by name.
