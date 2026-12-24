---
"@aburi/diff": minor
---

`aburi diff` no longer pairs a Symbol with one of another language. A class, a function or a dropped DTO deleted from a TypeScript file while its port was added in a Python one was matched on its name, its signature or its logic, and reported as one `moved+changed` (or `moved`) Symbol, so `--fail-on removed` passed the removal of the old API. It is now one `removed` and one `added` Symbol, or one `droppedRemoved` and one `droppedAdded`, and a removed Symbol is never `duplicateOf` one in another language. Diffs of a workspace in one language are unchanged.
