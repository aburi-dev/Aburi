---
"@aburi/types": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
"@aburi/github-action": patch
---

Renaming a class field no longer files every method that reads it as a logic change. `aburi diff` now writes `delta.logicRenames` on every changed pair: the renames that alone account for its logic change, each `{ kind, from, to }`. A `field` is a class's data member read as `this.<name>`, taken where no member of the class reads the old name any more, none read the new one before, and the two sides line up on it; a `symbol` is one the diff paired under another name, read as `this.<name>` by its class's members or by its bare name in its file and wherever a call resolves to it; a `parameter` is one renamed in place in its signature. The rename has to reproduce the head's rules, effect targets and middleware exactly, so a body that also changed, or that starts reading a different variable, is still a logic change. `diff.md` lists those changes in a folded `🏷 Rename-only changes` section with the renames on each row, the Slice View reads them as `renames only`, and `--fail-on logic-changed` leaves them to the new `logic-changed:renamed`, printing on stderr the ones it did not count. `logicChangedOnlyByRenames` in `@aburi/types` is the one test the report and the gate share.
