---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/lang-typescript": minor
"@aburi/effects-trpc": minor
"@aburi/effects-prisma": minor
"@aburi/effects-drizzle": minor
"@aburi/effects-fetch": minor
---

Effect plugins are told more of what a call's receiver is, and four of them read it. A stored IR reports the effects below as added or removed once, on the Symbols that make the calls and on their callers.

**effects-trpc** follows a client through a local or a field: `trpc.getUser.queryOptions()` beside `const trpc = useTRPC()` and `client.createUser.mutate()` beside `const client = useTRPCClient()` are `network.rpc`, where the hooks come from a module that builds them with `createTRPCContext`, the layout tRPC documents for TanStack React Query. In a file that imports a client package, a receiver that nothing ties to the client is no longer one for `query` and `subscribe`, so an RxJS `this.route.params.subscribe()` or a resolver's `ctx.db.query()` stays in `calls[]`; tRPC's own verbs on such a receiver are `medium`. A name with the word `trpc` or `client` on the way to the procedure still makes the receiver a client (`this.trpcClient`, `event.locals.trpc`), unless `client` is the word and the name is declared with another package's type. A call on another call's result is never tRPC's, and neither is one on a `Map` or another of the platform's collections.

**effects-prisma** and **effects-drizzle** leave alone a receiver declared as another API's: `sessions.delete(id)` beside `const sessions = new Map()`, `conn.execute()` beside a `PoolConnection` from `mysql2`, and an SDK's resources (`stripe.customers.create()`, `openai.chat.completions.create()`). Where a client's name has a type of another package's (`db.update(users)` beside `db: DB` from a private `@company/db`), the effect is kept at `medium`; for Prisma, listing the package in the plugin's `clientModules` makes it `high`. A type is another package's only where a `package.json` at or above the file that imports it depends on the package. A workspace type (`type Db = typeof db`), a type from a path alias the scan cannot resolve, and another package's type that is named for the library (`PrismaService` from `nestjs-prisma`) are read as before.

**effects-fetch** records the requests a SvelteKit `load`, endpoint, action, `handle`, `handleFetch`, `handleError` or `reroute` makes with the `fetch` it is handed (`load({ fetch })`, `event.fetch()`), when `@aburi/framework-sveltekit` is loaded.

`ClassifyContext.file.imports` is one frozen array for all the calls that see the same imports, a Symbol's own calls always among them, where `@aburi/core` copied it for each call. It is typed `readonly ImportEdge[]`, and a plugin that changed the array now throws. A plugin that keeps what it reads off the imports by that array, as `@aburi/effects-mongoose` does, now finds it again: a file with 3,600 calls and 120 imports of schema modules ran past `parseTimeoutMs` and was skipped, and now takes under a second. `ClassifyContext.file.declared` holds the names the file declares at its top level.

`CallCandidate` gains `receiverRootType` and `receiverRootCall`, what the receiver is a member of, and `headParameter` (a `ParameterRead`), the parameter the callee's leading name reads, all optional and set by lang-typescript. `ImportEdge` and `PackageReference` gain `external`, set by the scan: the names an edge binds that a package outside the workspace is known to export. `@aburi/plugin-registry/plugin-input` exports `nameImportGate`, `otherApiOfType` and `otherApiOfReceiver`, with the types `LibraryNaming` and `OtherApi`.
