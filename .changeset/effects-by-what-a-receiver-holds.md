---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/lang-typescript": minor
"@aburi/effects-trpc": minor
"@aburi/effects-prisma": minor
"@aburi/effects-drizzle": minor
"@aburi/effects-fetch": minor
"@aburi/effects-mongoose": patch
---

Effect plugins are told more of what a call's receiver is, and four of them read it. A stored IR reports the effects below as added or removed once, on the Symbols that make the calls and on their callers.

**effects-trpc** follows a client through a local or a field: `trpc.getUser.queryOptions()` beside `const trpc = useTRPC()` and `client.createUser.mutate()` beside `const client = useTRPCClient()` are `network.rpc`, where the hooks come from a module that builds them with `createTRPCContext`, the layout tRPC documents for TanStack React Query. In a file that imports a client package, a receiver that nothing ties to the client is no longer one for `query` and `subscribe`, so an RxJS `this.route.params.subscribe()` or a resolver's `ctx.db.query()` stays in `calls[]`; tRPC's own verbs on such a receiver are `medium`. A call on another call's result is never tRPC's.

**effects-prisma** and **effects-drizzle** leave alone a receiver declared as another API's: `sessions.delete(id)` beside `new Map()`, `conn.execute()` beside a `PoolConnection` from `mysql2`, and an SDK's resources (`stripe.customers.create()`, `openai.chat.completions.create()`). A workspace type (`type Db = typeof db`) and another package's type that is named for the library (`PrismaService` from `nestjs-prisma`) are read as before. If a private package publishes your Prisma client under another type name, list it in the plugin's `clientModules`.

**effects-fetch** records the requests a SvelteKit `load`, endpoint, action or hook makes with the `fetch` it is handed (`load({ fetch })`, `event.fetch()`), when `@aburi/framework-sveltekit` is loaded.

`ClassifyContext.file.imports` is one frozen array for all the calls of a file that see the same imports, typed `readonly ImportEdge[]`. A plugin that changed the array now throws. `@aburi/effects-mongoose` keeps what it reads off the imports by that array, which it could not before: a file with 3,600 calls and 120 imports of schema modules ran past `parseTimeoutMs` and was skipped, and now takes under a second.

`CallCandidate` gains `receiverRootType` and `receiverRootCall`, what the receiver is a member of, and `headParameter`, the parameter the callee's leading name reads, all optional and set by lang-typescript. `ImportEdge` gains `external`, set by the scan on the edges of a package outside the workspace. `@aburi/plugin-registry/plugin-input` exports `nameImportGate`, `isTypeOfAnother` and `isReceiverOfAnother`.
