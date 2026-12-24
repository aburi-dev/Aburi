---
"@aburi/config": minor
"@aburi/cli": patch
---

A `frameworkHints` rule whose `derivedBy` holds `;` is a config error (exit 2) naming the hint and the rule. The core splits a classification's `derivedBy` into entries on `;`, so `"acme;x"` reached the IR as `acme` and `x`, neither under the prefix the hint registered.
