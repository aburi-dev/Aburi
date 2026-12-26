# @aburi/effects-trpc

tRPC effect plugin for `@aburi/core`. Classifies tRPC **client** procedure calls
into the core `network.rpc` effect so the IR can show that a method reaches a
remote procedure rather than leaving the call as an opaque string in
`Symbol.calls[]`.

Recognised shapes:

| Source shape | Effect | `derivedBy` |
|---|---|---|
| `<client>.<path…>.query(...)` (vanilla client) | `network.rpc` | `effects-plugin:trpc:query:<path>` |
| `<client>.<path…>.useQuery / useInfiniteQuery / useSuspenseQuery / useSuspenseInfiniteQuery / usePrefetchQuery / usePrefetchInfiniteQuery(...)` | `network.rpc` | `effects-plugin:trpc:query:<path>` |
| `<client>.<path…>.mutate(...)` / `.useMutation(...)` | `network.rpc` | `effects-plugin:trpc:mutation:<path>` |
| `<client>.<path…>.subscribe(...)` / `.useSubscription(...)` | `network.rpc` | `effects-plugin:trpc:subscription:<path>` |
| `<proxy>.<path…>.queryOptions / infiniteQueryOptions / mutationOptions / subscriptionOptions(...)` (`@trpc/tanstack-react-query`), at `medium` | `network.rpc` | `effects-plugin:trpc:query / mutation / subscription:<path>` |

`<path>` is the router-relative procedure path — `client.user.byId.query()`
records `user.byId`. A leading `this` receiver is stripped first, so
`this.trpc.user.byId.query()` inside a class method produces the same path as the
same procedure called through a module-level binding.

Under the TanStack React Query integration a component names the procedure
through an options factory (`useQuery(trpc.greeting.queryOptions(input))`) and
hands the options to TanStack's own hook or `QueryClient` method, which no plugin
claims. The factory is the call site that names the procedure, so the effect is
recorded there, at `medium`: options can be built and never sent.

### Why every family maps to `network.rpc`

tRPC v11 runs subscriptions over either `wsLink` (WebSocket) or
`httpSubscriptionLink` (SSE), and the transport is not decidable from the call
site — committing to `network.ws` would be a guess. `network.rpc` is
transport-agnostic and correct for all three families; the query / mutation /
subscription distinction rides in `derivedBy` instead. Consumers that need it
read the suffix, and `Effect.target` still carries the verbatim callee.

### Layered gate

A file that imports `@trpc/client`, `@trpc/react-query`, `@trpc/next` or
`@trpc/tanstack-react-query` (or any
subpath such as `@trpc/client/links/httpBatchLink`) is a prerequisite, and the
target must have at least three segments — tRPC's proxy is always addressed as
`<client>.<procedure path…>.<terminal>`, so even a top-level procedure
(`client.getUser.query()`) has three. The prefix match keeps lookalikes (`@trpc/client-mock`, `@trpc/react-query-devtools`)
out.

The common layout wraps `createTRPCReact` in `src/utils/trpc.ts` and has
components `import { trpc } from "~/utils/trpc"`. Such a file passes the gate
for the calls on the name it imports from the wrapper, because the module that
declares `trpc` imports `@trpc/react-query`, whatever barrels lie between. So
does a name initialized with what such an import gives, a `const`, a `let` or a
class field: `const trpc = useTRPC()` and `const client = useTRPCClient()`,
whose hooks a module builds with `createTRPCContext`. So does a parameter or a
field declared with a client's type (`api: TRPCClient<AppRouter>`). A call on any other receiver in it is not
classified: a tRPC client goes by any name.

A class of your own whose module imports a client package is no client itself.
A call on a receiver declared with one is read as the next paragraph reads a
name nothing places, so `this.trpc.client.post.list.query()` beside
`trpc: TrpcService` is a client's and `this.session.user$.subscribe(…)` beside
`session: Session` is not.

In a file that imports a client package itself, a receiver none of that places
is read by its name and its terminal. One with a word `trpc` or `client`
(`this.trpcClient`), or reached through a member with one
(`event.locals.trpc.post.list.query()`), is a client. On any other, `query` and
`subscribe`, which database drivers and RxJS share, are not classified, and
tRPC's own verbs (`useQuery`, `mutate`, `queryOptions`) are, at `medium`. A name
declared with another package's type (`client: Redis`) is a client only by the
word `trpc`. A call on another call's result (`ticks$.pipe(…).subscribe(…)`) and
one on a `Map` or another of the platform's collections are never a client's.

### Server-side routers belong to framework-trpc

This plugin does **not** classify `t.router({...})` or
`publicProcedure.input(...).query(resolver)`. A router definition is a Boundary, not a call that reaches the
network, and per [`extension-vocab.md`](../../docs/design/extension-vocab.md)
a `type: "effects"` plugin may not declare the `framework:trpc:*` extKinds that
Boundary classification would need. That belongs to
[`@aburi/framework-trpc`](../framework-trpc/README.md).

This matters concretely because the two sides collide: the language plugin
normalizes `publicProcedure.input(schema).query(resolver)` to
`publicProcedure.input.query`, which is structurally identical to a client call.
What tells them apart is the chain, which the target keeps: **a `query` whose
chain starts from a name that is `procedure` or ends in `Procedure`
(`publicProcedure`, `protectedProcedure`), or that reads `procedure` straight
off its root (`t.procedure.query`), is never classified**. Those are the names
tRPC's documentation and create-t3-app give a base procedure, and the
convention `@aburi/framework-trpc` reads a procedure by, applied here after a
leading `this` is stripped so that a client reached as `this.trpc…` reads like
any other. In a file that imports a tRPC client, the plugin declines such a
call when it has three or more segments, so it stays in `calls[]` and is listed
in the IR's `stats.declinedCalls` under `effects-plugin:trpc:procedure-query`,
which `aburi explain` shows under the Symbol that builds the router. A
two-segment `protectedProcedure.query(resolver)` is left unclassified with no
entry. The rule is scoped to `query` alone — the server
spells its other verbs `mutation` / `subscription`, which are absent from the
client vocabulary.

Every other `query` on a client is a client call, whatever else the file
imports: `client.user.byId.query({ id })` in a server-side test, a
script or a Next.js file beside an adapter import is `network.rpc`.

A client call also declares the procedure it calls, its family and path, which the scan matches
to the procedure `framework-trpc` finds at that path: `api.post.byId.useQuery()` is served by
the router that holds `byId` under `post`. A path with a computed key declares none.
[`endpoint-matching.md`](../../docs/design/endpoint-matching.md) has the contract.

### Known limitations

- **Another API's `query` behind a name that says client.** In a file that
  imports a tRPC client, `this.dbClient.pool.query(sql)` is `network.rpc` tagged
  `query:pool`, unless `dbClient` is declared with another package's type.
- **A client nothing ties to its module.** In a file that imports a tRPC client,
  `api.post.list.query()` is left alone where `api` is a parameter with no
  client type, or a variable or a field assigned its client after it is
  declared, as `ctx.db.query(sql)` is. A name with a word `trpc` or `client`, or
  the client's type (`api: TRPCClient<AppRouter>`), places it.
- **A router key named `procedure`.** `client.procedure.list.query` reads
  `procedure` straight off its root, as `t.procedure.query` does, so it is
  declined rather than recorded.
- **A base procedure under another name.** `const authed = t.procedure.use(auth)`
  followed by `authed.input(schema).query(resolver)` has no procedure name on
  its chain, so it is left in `calls[]` with no `stats.declinedCalls` entry.
- **Multi-segment receivers over-qualify the recorded path.** The path is taken as
  everything between the first segment and the terminal, which is exact for
  `client.user.byId.query()` and for `this.trpc.user.byId.query()` after the `this`
  strip. A client reached through a longer chain — `api.trpc.user.byId.query()`, or
  a `this` aliased to `self` — records `trpc.user.byId` instead of `user.byId`. The
  effect and its `target` are still correct; `derivedBy`'s path and the request's
  are over-qualified, and the request's path is what the `logic` fingerprint reads
  and what is matched against the procedures a router serves. Nothing in the target
  string marks where the binding ends and the router path begins, so this is a
  floor for any syntactic classifier.

### Deliberately unclassified surfaces

- `trpc.useUtils()` / `useContext()` and the cache helpers reached through them
  (`utils.post.all.invalidate()` / `.fetch()` / `.prefetch()` / `.ensureData()`) —
  most of them touch the cache alone, and whether the others send a request is
  the cache's to say.
- `queryKey()` / `queryFilter()` / `pathKey()` from `@trpc/tanstack-react-query`
  — they build a key or a filter for the `QueryClient`'s cache methods, and name
  no request.
- `createCaller` server-side invocations (`caller.user.byId()`) — invoked by the
  procedure's own name, so there is no terminal to match.

## Install

```bash
pnpm add -D @aburi/effects-trpc
```

## Usage

```ts
import { trpcEffectsPlugin } from "@aburi/effects-trpc"
```

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
