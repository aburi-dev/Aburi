# @aburi/effects-redis

## 0.1.2

### Patch Changes

- 95b4537: A request sent through Nuxt's functions or a typed client is a `network.http` effect, with its method and URL, and is joined to the route that serves it. `effects-fetch` reads `ofetch`, the `$fetch`, `useFetch` and `useLazyFetch` a Nuxt or Nitro package has as globals, a Nitro event's `$fetch`, a Hono client's `client.users[":id"].$get()` (and its `$ws()`, a `network.ws`), an `openapi-fetch` client's `client.GET("/users/{id}")` and a client `oazapfts` generates. Each of these stayed in `calls[]`, so a page and the route it calls were unrelated to a diff.
  
  Other generators, and hand-written wrappers, send their requests through a function of the workspace. `pluginOptions["effects-fetch"].requestFunctions` names it, a method of a workspace class included, and says where a call spells the URL and the method, and each call is then read as the request it makes.
  
  What a class field is made with is read as what a `const` is: `this.http.get("/users")` beside `private http = axios.create({ baseURL: "/api" })` is a request, as `this.redis.get(key)` beside `private redis = createClient()` is a read, and `this.repo.save(user)` beside `private repo = makeRepo()` resolves to the method of the class `makeRepo` gives back.
  
  The `baseURL` an axios instance is made with is part of its requests' URL: `api.get("/users")` beside `axios.create({ baseURL: "/api" })` asks for `/api/users`, and one whose base the source does not spell, or that is known by its type alone, for `*/users`. A stored IR has such a request without its base, so the first diff against one reports it as modified. An option written past a spread is read in both plugins: `{ ...init, method: "DELETE" }` is a `DELETE`.
  
  A plugin finds what a call that made a value was handed in the new `args` of `receiverCall`, `receiverRootCall`, `calleeCall` and `ImportedValue`, object literals with a spread, wrapped options and functions that give back a text in new fields of `CallCandidate`, and the frameworks a file's evidence records in `ClassifyContext.frameworks`. An effects plugin that sets `readsWorkspaceMethods` is asked about calls of the workspace's own methods, for its options to name one. `@aburi/plugin-registry/requests` reads a request's options and joins its base. `aburi init` lists `effects-fetch` for a workspace that depends on `ofetch`, `hono`, `openapi-fetch` or `oazapfts`.
- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 2cc983e: The `Valkey` class iovalkey exports, and `Valkey.Cluster`, are read as its client: `this.valkey.get(id)` beside `import { Valkey } from "iovalkey"` and `private valkey = new Valkey()` is `x-redis:read` at `high`.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- b4b3532: New package `@aburi/effects-redis` classifies the commands an ioredis, iovalkey, node-redis (`redis`, `@redis/client`) or Upstash (`@upstash/redis`) client sends as `x-redis:read` or `x-redis:write`, as Redis's own command table flags each, and its Pub/Sub as `event.publish` and `event.subscribe`. A client is placed by the type it is declared with, a class of the workspace's own that extends it, the call that makes it (`createClient()`, `Redis.fromEnv()`), or the module it is imported from, each at `high`; a client an awaited call gives back, or one a type alias of the workspace declares, by its name (`client`, `this.redis`, `redisClient`) at `medium`. A `multi()` or `pipeline()` is classified per command. Method names are read as each client spells them (`hgetall`, `hGetAll`, `HGETALL`, `zRangeWithScores`, `getBuffer`), and ioredis's `call("SET", …)` by its first argument. `derivedBy` carries the command and its key, `effects-plugin:redis:<command>:<key>`. Scripts (`eval`, `evalsha`, `fcall`) and commands the source does not spell, such as `sendCommand([…])` or `pipeline([…])`, are declined on a client its type, the call that makes it or its module places, and left alone on one only its name places. `aburi init` now writes `effects-redis` for a workspace that depends on one of those packages.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
