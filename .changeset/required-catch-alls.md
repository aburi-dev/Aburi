---
"@aburi/core": patch
"@aburi/framework-express": patch
"@aburi/framework-nestjs": patch
"@aburi/framework-next": patch
---

A catch-all that needs a segment no longer serves the path without one. Next.js's `app/docs/[...slug]/route.ts` and Express 5's `/docs/*slug` answer `/docs/a` and not `/docs`, but both were recorded as `/docs/{slug...}`, which takes any number of segments, so a request to `/docs` was joined to them. They are now `/docs/{slug}/{...}`. Next.js's `[[...slug]]` and Express's `{*slug}`, which do serve `/docs`, stay `/docs/{slug...}`.

A request that both a route and a catch-all below it answer, `/docs` beside `/docs/{slug...}`, joins the route alone, as a router prefers it. It was joined to both. Compared with a stored IR, a Next.js `[...slug]` handler and an Express or NestJS route at `*name` report their changed path once.
