---
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/types": minor
---

`aburi diff` keeps a route one Symbol when a parameter in its path is renamed along with its body or its middleware. A registration is named by its path, so `router.delete("/users/:id", requireAdmin, …)` edited to `router.delete("/users/:userId", …)` was a `removed` Symbol beside an `added` one, and the dropped `requireAdmin` showed on the removed side alone. Two Symbols of one file, or of a file git renamed, are now paired where they serve one endpoint, parameter names aside, and no third Symbol serves it. A route whose mount prefix no file says is paired only within the router or the class it is registered on. That holds for every framework whose plugin declares routes: a `.route(path)` chain that gained or lost its last method, which renames it, and a NestJS method renamed under its decorator are paired too. The rationale is `name-signature`, and the entry carries `throughRoutes`, the number of routes the two share. A path changed any other way, `/v2` in front of it included, is still one route removed and one added, unless a later stage pairs the two on their logic.

`@aburi/diff` exports the stage as `matchStageServedRoutes`, and `@aburi/core` the prefix such a route opens with as `UNKNOWN_HTTP_PREFIX`.

`diff.md` names the endpoint under the heading of an entry whose Symbol serves one, ``**Route**: HTTP `DELETE */users/{id}` ``, and a pair whose routes differ gets `- route` and `+ route` lines, a method that lost its route decorator among them. The annotations hold it first in `details`.
