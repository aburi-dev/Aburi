---
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/types": minor
---

`aburi diff` keeps a route one Symbol when a parameter in its path is renamed along with its body or its middleware. A registration is named by its path, so `router.delete("/users/:id", requireAdmin, …)` edited to `router.delete("/users/:userId", …)` was a `removed` Symbol beside an `added` one, and the dropped `requireAdmin` showed on the removed side alone. Two Symbols of one file, or of a file git renamed, are now paired where they serve one endpoint, parameter names aside, and no third Symbol serves it. That holds for every framework whose plugin declares routes: a `.route(path)` chain that gained or lost its last method, which renames it, and a NestJS method renamed under its decorator are paired too. The rationale is `name-signature`, and the entry carries `throughRoutes`, the number of routes the two share. A path changed any other way, `/v2` in front of it included, is still one route removed and one added.

`@aburi/diff` exports the stage as `matchStageServedRoutes`.

`diff.md` names the endpoint on every entry whose Symbol serves one, ``**Route**: HTTP `DELETE */users/{id}` ``, and a pair whose routes differ gets `- route` and `+ route` lines. The annotations hold it first in `details`.
