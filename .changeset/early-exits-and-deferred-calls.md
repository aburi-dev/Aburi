---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/markdown-projection": minor
"@aburi/lang-rust": minor
"@aburi/lang-go": minor
"@aburi/cli": minor
---

What Rust's `?` and Go's `defer` and `go` decide is a logic change.

- `?` returns early with the error, so it is a guard, named by the calls it is written on: `load(…)?`, `self.repo.find(…).await?`. A `?` replaced with `.unwrap_or_default()` moved no rule.
- `defer s.mu.Unlock()` is a `defer` rule and `go audit(event)` a `spawn` rule, two rule types new to the IR. A lock no longer held to the end of a function, or a call no longer waited for, was an edit of nothing the report names.
- `assert_eq!(total, 0)` reads `total == 0` and `assert_ne!(a, b)` reads `a != b`, where both read as their two operands with a comma between, so one turned into the other changed nothing.

The `logic` fingerprint of a Rust or Go body that holds one moves once.
