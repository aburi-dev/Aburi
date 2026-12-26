---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/lang-typescript": minor
"@aburi/effects-fetch": minor
"@aburi/effects-axios": minor
"@aburi/cli": minor
---

A request sent through Nuxt's functions or a typed client is a `network.http` effect, with its method and URL, and is joined to the route that serves it. `effects-fetch` reads `ofetch`, the `$fetch`, `useFetch` and `useLazyFetch` a Nuxt or Nitro package has as globals, a Nitro event's `$fetch`, a Hono client's `client.users[":id"].$get()` (and its `$ws()`, a `network.ws`), an `openapi-fetch` client's `client.GET("/users/{id}")` and a client `oazapfts` generates. Each of these stayed in `calls[]`, so a page and the route it calls were unrelated to a diff.

Other generators, and hand-written wrappers, send their requests through a function of the workspace. `pluginOptions["effects-fetch"].requestFunctions` names it and says where a call spells the URL and the method, and each call is then read as the request it makes.

The `baseURL` an axios instance is made with is part of its requests' URL: `api.get("/users")` beside `axios.create({ baseURL: "/api" })` asks for `/api/users`, and one whose base the source does not spell for `*/users`. A stored IR has such a request without its base, so the first diff against one reports it as modified. An option written past a spread is read in both plugins: `{ ...init, method: "DELETE" }` is a `DELETE`.

A plugin finds what a call that made a value was handed in the new `args` of `receiverCall`, `receiverRootCall`, `calleeCall` and `ImportedValue`, object literals with a spread, wrapped options and functions that give back a text in new fields of `CallCandidate`, and the frameworks a file's evidence records in `ClassifyContext.frameworks`. `@aburi/plugin-registry/requests` reads a request's options and joins its base. `aburi init` lists `effects-fetch` for a workspace that depends on `ofetch`, `hono`, `openapi-fetch` or `oazapfts`.
