---
"@aburi/types": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

A route handler whose file moved to another path is an API change. `app/api/orders/route.ts` renamed to `app/api/admin/orders/route.ts` holds the same code, so it was folded under Moved as "no semantic change" while every client of `/api/orders` got a 404. Such a pair is now `moved+changed` with `delta.routesChanged`, listed under API changes with its old route on a `-` line and its new one on a `+` line, and `--fail-on api-changed` counts it. A parameter's new name, a route group's directory or a mount prefix only one scan could read is no change of route, and a base that records no routes is not compared. A pair that stayed where it was is not compared either: what moved its routes is the mount or the controller above it.

A page (`page.tsx`, SvelteKit's `+page`, a React Router route module) declares no route, so one that moved is still a move. `@aburi/types` exports `changesApiOrRoutes`, which the report and the gate share.
