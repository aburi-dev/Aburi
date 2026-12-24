---
"@aburi/lang-typescript": patch
---

Switching Prettier's `semi` option is no longer a syntax-only change. With `semi: false` a formatter writes a `;` before a line that opens with `(`, `[` or a backtick, so that it does not join the line above, and the grammar reads that `;` as an empty statement of its own, which `syntax` counted as an added one. An empty statement among other statements is now left out of the normalized string; one that is a loop's or a branch's whole body (`while (next());`) stays in it, and so does one that keeps the string after it from being a directive (`; "use strict"`).

The `syntax` fingerprint of a Symbol that holds such a `;` moves once.
