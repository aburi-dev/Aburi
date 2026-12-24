---
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/types": minor
---

A change that only reorders a Symbol's rules, such as two guards swapped or an object constant's keys reordered, now says so. The `logic` fingerprint reads rules in order, but every rule still paired with its counterpart, so `delta.rules` was empty and the report wrote "logic fingerprint changed; no field-level detail was recorded". `delta.rulesMoved` names the rules that moved, the fewest whose move accounts for the new order, each as both sides hold it, and the report writes `- guard      user.admin  base L8  # order` and `+ guard      user.admin  L7  # order`.

Each element a delta array holds as `modified` now comes with the base element the diff paired it with, in `modifiedFrom`, and the report writes the two one above the other. Of two rules of one type edited in the same Symbol it wrote each new text alone, marked `# changed`, since it had to work the pairing out again from the two Symbols and could not. A `diff.json` written before the field keeps that mark for every modified element, those the report could work out before included.

Both fields are optional additions to `aburi.diff.v1.json`, and a current writer always emits `rulesMoved`. `@aburi/types` exports `RuleMove`.
