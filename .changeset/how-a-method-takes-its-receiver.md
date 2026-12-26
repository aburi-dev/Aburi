---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-rust": minor
"@aburi/lang-go": minor
"@aburi/cli": minor
---

A method that takes the value it is called on another way is an API change. Rust's `&self` turned into `&mut self` or `self`, and Go's `(s Store)` turned into `(s *Store)`, refuse callers that compiled before, and were reported as an edit outside the API. A signature now records its `receiver`: Rust's `self` as written, and `pointer` or `value` for Go. The api fingerprint reads it, the diff says `receiverChanged`, and the entry shows `- receiver   &self` / `+ receiver   &mut self`.

The `api` fingerprint of every Rust and Go method moves once, so a diff against an IR stored before this release lists them under API changes. TypeScript and Python fingerprints stay as they are.
