---
"@aburi/lang-rust": patch
---

A raw identifier no longer withdraws its file: `fn r#async()` was refused with `qualified name "StderrReader.r#async" contains the non-identifier segment "r#async"`, which cost the file its Symbols and the scan its clean exit. It is now named by what it names, `StderrReader.async`, and so are calls, paths, bindings and types that write one, so `StderrReader::r#async(…)` resolves to it and `use crate::r#impl::f` reaches `impl.rs`.
