---
"@aburi/core": minor
"@aburi/framework-express": patch
"@aburi/framework-fastify": patch
"@aburi/framework-hono": patch
---

A file of a few thousand Express, Hono or Fastify registrations is scanned in time proportional to its length. Each registration used to read the whole module again, so past about 2,000 routes a file ran out of `parseTimeoutMs` and left the IR whole, with a warning and exit 3.

For plugin authors: `@aburi/core` exports `oncePerModule`, which reads a module for the first of a file's Symbols and remembers the answer for the rest, and `oncePerFile`, the same for what needs no syntax node. `asSyntaxNode` no longer reads a node's `text`, `children` and `namedChildren` to check them, only that they are there.
