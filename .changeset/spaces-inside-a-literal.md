---
"@aburi/lang-typescript": patch
"@aburi/lang-python": patch
"@aburi/lang-go": patch
"@aburi/lang-rust": patch
---

An edit to the whitespace inside a literal is read. The text a fingerprint reads, and a rule's as it enters the IR, has each run of whitespace collapsed to one space, so `mode: "fast  lane"` → `mode: "fast lane"`, which no longer compiles for its callers, moved `syntax` alone and `--fail-on api-changed` passed over it, as an edit to a guard's `x === "a  b"` moved no `logic`. A plugin now writes each space of a run after the first as an escape its language has, `"fast \u0020lane"`, in a type, a decorator, a member and a rule. TypeScript's template literal types write theirs the same way. The spaces that indent a line of a string written over lines, as a query in Python's `"""` or a Go raw string, and the text of a template outside a type are still read as one space each; those after a line break a string escapes (`"a\n  b"`) are not.

`@aburi/lang-go` and `@aburi/lang-rust` also escape a character a reader cannot see in a string, such as a no-break space, as the other two do. A string of bytes is written with `\x20` and `\xa0`.

The fingerprints of a Symbol that holds such a literal move once: `api` or `shape` for a type or a decorator, `logic` for a rule, and in Rust `syntax`.
