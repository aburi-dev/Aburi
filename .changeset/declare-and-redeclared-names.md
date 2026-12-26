---
"@aburi/lang-typescript": minor
---

Adding or removing `declare` on an enum, a class, a namespace or a binding is now a syntax-only change. It decides whether the declaration is there at run time, and moved no fingerprint. Compared with a stored IR, each such ambient declaration, and each inside an ambient namespace, reports a syntax-only change once.

A `var` declared twice now gives a value rule for each statement, so `var LIMIT = 1; var LIMIT = 2` changed to `= 3` moves `logic`; only the first value was read.

Two names of one file that differ in Unicode composition alone (`café` written with one code point and with two) are two bindings, and are no longer folded into one symbol. They claim one id, so the file is withdrawn from the scan and named in a warning, as for any other id claimed twice.
