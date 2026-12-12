---
"@aburi/lang-typescript": patch
---

A tagged template with type arguments now reads like the same template without them when a chain is written on its result: ``sql<number>`count(*)`.mapWith(Number)`` gives `sql` the `chainedCalls` `["mapWith"]`, and the chain goes on through the `!`s, parentheses, `as` and `satisfies` written on it however the grammar grouped the type arguments. An `await` written before such a tag sets `inAwait` on the call that ends the chain rather than on the tag's call, a `return` of the awaited chain records that call too, a concise arrow whose body awaits the chain keeps its `return` rule, and a member called on the awaited value in parentheses (``(await sql<number>`…`).at(0)``) is a dynamic `<computed>` receiver, not one named after the tag. An operator written before the tag applies to the whole chain, and a rule's text keeps the parentheses around it that TypeScript needs.
