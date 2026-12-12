---
"@aburi/lang-typescript": patch
---

A tagged template with type arguments now reads like the same template without them when a chain is written on its result: ``sql<number>`count(*)`.mapWith(Number)`` gives `sql` the `chainedCalls` `["mapWith"]`. An `await` written before such a tag sets `inAwait` on the last call of the chain rather than on the tag's call, a `return` of the awaited chain records that call too, and a member read off the awaited value in parentheses (``(await sql<number>`…`).at(0)``) is a dynamic `<computed>` receiver, not one named after the tag.
