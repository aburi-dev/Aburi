---
"@aburi/markdown-projection": minor
"@aburi/cli": patch
"@aburi/types": minor
---

`diff.md` lists the API changes no other module can reach apart from the ones it can. The `api` fingerprint reads any Symbol's signature, so an unexported helper's edited parameter or a `#private` method's return type stood under ⚠ API changes, which asks the reviewer to check every caller, and on many pull requests filled it. Such an entry is now under 🔧 Logic changes when its logic changed too, under 🧬 Type changes when its members did, and otherwise in a section of its own, 🔩 Internal API changes, after them. The rule is the one `--fail-on-scope exported` counts by, except that a handler a framework calls and every Symbol of a module that marks no export the scan reads, as a CommonJS one, stay under API changes. The Overview has a row for each, and `annotations.json` leaves them out.

`diff.json` and what `--fail-on` counts are unchanged. A projection without the head's Symbols (`projectDiff` with no `head`) lists every API change as before.

`@aburi/types` exports `isReachableByName`, whether code outside a Symbol's module can reach it by name.
