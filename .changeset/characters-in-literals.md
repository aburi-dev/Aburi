---
"@aburi/lang-typescript": minor
"@aburi/lang-go": minor
---

A character a reader cannot see, or a run of spaces, inside a template literal, a regular expression, a string with an escape that has no value, JSX or a Go rune now reaches the `logic` fingerprint. The rule texts were written as in the source and then had their whitespace collapsed, so an ideographic space replaced by a plain one (`` name === `a　b` ``), `/a  b/` → `/a b/` or `'　'` → `' '` in a condition was reported as a syntax-only change. Such a character is now escaped, as a string's is: `` `a\u3000b` ``, `/a \u0020b/`, `&#x3000;` in JSX, and `\n` for a line break in a template. The indentation of a template laid out over lines and the ASCII whitespace of JSX still collapse, since a formatter writes them.

Compared with a stored IR, a rule holding such a literal reports a logic change once.
