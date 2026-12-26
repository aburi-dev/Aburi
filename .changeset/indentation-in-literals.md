---
"@aburi/lang-go": patch
"@aburi/lang-python": patch
"@aburi/lang-rust": patch
---

Re-indenting a string written over lines no longer reads as a logic change when it is indented with tabs or gains its first indentation. Go's raw string, Python's `"""` and a Rust string holding a line break kept a tab as `\t` and an unindented line without a space, so only a change between numbers of spaces was a syntax-only change. A line is now written after `\n` and one space whatever indents it.

Compared with a stored IR, a rule holding such a string reports a logic change once.
