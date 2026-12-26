---
"@aburi/lang-typescript": patch
"@aburi/cli": patch
---

A member or a statement that opens a line with a name such as `in`, `instanceof`, `in_reply_to_id` or `in_flight` is read in a file written without semicolons. The vendored grammar takes such a name for the `in` or `instanceof` operator and goes on with the line above, so an interface lost that member and the ones after it, gave the member above it the wrong type, and the scan warned of a recoverable parse error. A stored IR of such a file changes once: the lost members and Symbols are added.
