---
"@aburi/core": minor
"@aburi/framework-express": minor
"@aburi/framework-nestjs": minor
"@aburi/framework-hono": patch
---

A route path with an optional part is served at both of its spellings. Express's and NestJS's `/items/:id?` and `/users{/:id}/posts` declared no route at all, so a request to `/items` or `/items/42` joined nothing, and an Express mount at such a path served its router under a prefix no file says. The route now lists `/items` and `/items/{id}`. A path with more than four optional parts, an escaped character, a repeated parameter or a regular expression still declares none.

`@aburi/core` exports `routePathsOfPattern`, which gives every path a pattern is served at. `routePathOfPattern` still gives the one path of a pattern that has one, and `null` for a pattern that has several.
