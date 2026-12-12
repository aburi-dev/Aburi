---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/framework-nestjs": minor
"@aburi/framework-express": minor
"@aburi/framework-next": minor
"@aburi/framework-trpc": minor
"@aburi/effects-fetch": minor
"@aburi/effects-axios": minor
"@aburi/effects-trpc": minor
---

A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification (`{ protocol, method, path }`, with `on` for the router a route is registered on and `mount` for a router mounted under a path), and effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` or `{ protocol: "trpc", method, path }`). The core composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match the most of its literal segments; tRPC paths match exactly. A URL to a named host asks for nothing. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 holds the edges to exactly what `servedBy` says.

NestJS route methods declare their controller's paths joined with their own behind `*/`, Express registrations the paths their chain names with `use(path, router)` as a mount, Next.js route handlers the path their `app/` directories spell for each verb they export, and tRPC routers each procedure at its key path with the routers they hold or merge as mounts; a tRPC router's `calls` now include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and URL a request sends, and `effects-trpc` the family and path of a client call.

`aburi diff` clusters a request's two ends into one Slice, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.
