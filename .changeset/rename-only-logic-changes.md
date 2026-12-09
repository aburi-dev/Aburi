---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/github-action": patch
---

Renaming a class field no longer files every method that reads it as a logic change. `aburi scan` now writes the data members each kept class declares as `Symbol.fields`, each `{ name, text, static? }` with its declaration in canonical text; no fingerprint reads them. A language plugin sets them as `SymbolCandidate.fields`, and `@aburi/lang-typescript` lists a class's properties, auto-accessors and constructor parameter properties. `aburi diff` writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where the class declares the old name in the base alone and the new one in the head alone, alike but for the name, no member reads the old name any more or read the new one before, and the members line it up with the new name and with no other. A `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members, or by its bare name where every call by that name resolves to it on both sides and no parameter binds it. A `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, names inside strings, templates and regular expressions left as written, so a body that also changed, or that starts reading another field or variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
