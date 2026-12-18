---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/config": minor
"@aburi/cli": minor
"@aburi/plugin-registry": minor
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

A scan joins each request a Symbol sends to the Symbols whose routes serve it, across languages and frameworks. Framework plugins declare `routes` on a classification: endpoints (`{ kind: "endpoint", protocol, method, path }`), mounts of what another Symbol serves under a path (`{ kind: "mount", protocol, path, name }`), and the routers and apps routes are registered on (`{ kind: "scope", protocol, root? }`), with `on` naming the router or app an endpoint or mount is registered on. Effect plugins declare `request` beside an effect (`{ protocol: "http", method, url }` with the whole URL, or `{ protocol: "trpc", method, path }`). The core resolves `on` and each mounted name where the declaring Symbol is written, as it resolves the head of a call, composes the mounts, writes each kept Symbol's endpoints to `Symbol.routes`, records the request on the effect as `Effect.request` with the path its URL asks for, lists the Symbols serving it as `servedBy`, and draws one `via: "http"` Dependency per sender and server. A router no mount the scan reads reaches is served under a prefix no file says (`*/`), never at the root, which only an app, a Next.js route handler and a tRPC root router are served from. A declaration outside the grammar is left out with a warning.

HTTP paths match segment by segment, a `*` from a template matching within a segment and a prefix the source leaves to a substitution matching any leading segments, and a request joins the routes that match it most closely: the most literal segments equal, then the most matched around a substitution, then the most parameters, so a written route is preferred to a parameter and a parameter to a catch-all. tRPC paths match exactly. A URL to a named host, around a substitution or on any port, asks for nothing. A request to a route its sender serves joins no other route, and a test file's route serves only a test file's request. `matchEndpoints: false` in `aburi.json` keeps the routes and requests and matches none. The IR's invariant 26 matches every request again against the routes the Document records and holds `servedBy` and the edges to that answer. The schema leaves an endpoint's `protocol` open to later protocols and checks each protocol's path grammar.

NestJS route methods declare their controller's paths joined with their topmost route decorator's behind `*/`; Express apps and Routers declare scopes, registrations the paths their chain names on the app or router it starts from, and `use` a mount of each handler at its path, at `*/` where the path is one the module does not spell; Next.js route handlers a root scope and the path their `app/` directories spell for each verb they export; tRPC routers each procedure at its key path with the routers they hold or merge as mounts, the root router where its own file writes its type for clients, makes callers of it or hands it to an adapter. A tRPC router's `calls` include each router or procedure it holds by name. `effects-fetch` and `effects-axios` declare the method and the whole URL a request sends, axios's joined to a `baseURL` the call's own config writes, and `effects-trpc` the family and path of a client call. `spelledArgument` and `spelledMember` take `{ whole: true }` for a spelling that is not cut.

`aburi diff` clusters a request's two ends into one Slice where both changed, from a request either revision matched, and the Slice View draws a request under the member that sends it, marked *(request)* or *(request removed)*, with a heading that names the languages of a Slice holding more than one (`(3 symbols in py and ts)`). `aburi explain` lists a Symbol's `## Routes`, its `## Requests` with what serves each, and the Symbols it is `## Requested by`.
