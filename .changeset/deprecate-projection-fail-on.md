---
"@aburi/markdown-projection": patch
---

`evaluateFailOn`, `formatFailOnClause`, `formatFailOnTriggered`, `FAIL_ON_STATUSES` and the types beside them are deprecated, and will be removed from `@aburi/markdown-projection` in the next major version. They are not what `aburi diff --fail-on` runs: they take another grammar and read the summary, so a gate built on them can disagree with the CLI's. Use `parseFailOn`, `evaluateFailOn` and `formatFailOnMessage` of `@aburi/cli`.
