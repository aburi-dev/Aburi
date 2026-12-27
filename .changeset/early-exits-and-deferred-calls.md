---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-rust": minor
"@aburi/lang-go": minor
"@aburi/cli": minor
---

What Rust's `?` and Go's `defer` and `go` decide is a logic change.

- `?` returns early with the error, so it is a `propagate` rule, named by the calls it is written on: `load(…)?`, `self.repo.find(…).await?`. A `?` replaced with `.unwrap_or_default()` moved no rule.
- `defer s.mu.Unlock()` is a `defer` rule and `go audit(event)` a `spawn` rule. All three rule types are new to the IR. A lock no longer held to the end of a function, or a call no longer waited for, was an edit of nothing the report names.
- `assert_eq!(total, 0)` reads `total == 0` and `assert_ne!(a, b)` reads `a != b`, where both read as their two operands with a comma between, so one turned into the other changed nothing.

A rename those rules read is no logic change of the callers. The report files `self.load(id)?` made `self.load_user(id)?` under Rename-only changes where `load` was renamed, as it does `this.load(id)` in TypeScript, and so a field (`self.db.find(id)?`, `defer s.mu.Unlock()`) and a Go method's receiver (`s` made `st`). In every language a renamed method or function is now read wherever a rule calls it as a member: `repo.find(id)`, `Repo::open(path)?`, `utils.count()`. A signature records the name a Rust or Go method reads its receiver by as `receiverName`, which no fingerprint reads.

The `logic` fingerprint of a Rust or Go body that holds one moves once.
