---
"@aburi/core": minor
"@aburi/lang-python": patch
"@aburi/lang-go": patch
"@aburi/lang-rust": patch
"@aburi/lang-typescript": patch
---

`aburi scan` no longer stops with exit 1 and `markdown-projection invariant violated: what required on Rule(type=throw, …)` (or `condition required on Rule(type=switch, …)`, `condition required on Rule(type=guard, …)`) on Python, Go and Rust code that throws, switches or asserts on nothing. A bare `raise` outside an `except` block, Rust's `unreachable!()`, `todo!()`, `unimplemented!()` and `panic!()` given nothing, `assert!()` and `assert_eq!()` given nothing, and Go's `switch {` and `select {` now write their payload as `""`, which the report prints as `(empty)`, where they wrote a `null` the schema refuses. The TypeScript plugin does the same for a `switch` or a `case` whose value a syntax error left out.

A plugin's `walkBody` answer the schema refuses (`rules` that is not a list, or a rule with a key no rule has, a type outside the enum, a line below 1, `null` where its type requires a string, a payload its type does not take) now withdraws that file with `code: "rule-malformed"` and a message naming the plugin, the Symbol, the rule and the field, so the run exits 3 with the rest scanned and reported where it used to exit 1 with no report. `@aburi/core` exports `makeRule`, which takes a payload typed by the rule's type and writes `null` in every field the type does not take, with the `ConditionRuleType`, `ExpressionRuleType`, `LoopKind` and `RuleSite` types it is called with, and `ruleViolation`, which says why the schema refuses a rule and is null when it is a Rule.
