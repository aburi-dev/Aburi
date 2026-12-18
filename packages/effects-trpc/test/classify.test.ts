import { classifyInputsAround } from "@aburi/test-harness"
import { makeCall, makeCtx } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { classifyTrpcCall } from "../src/index"
import { makeTrpcClientImport, makeTrpcServerImport } from "./fixtures/context"

const clientCtx = makeCtx({ imports: [makeTrpcClientImport()] })
const bothCtx = makeCtx({ imports: [makeTrpcClientImport(), makeTrpcServerImport()] })

describe("classifyTrpcCall — client procedure calls", () => {
  it.each([
    ["client.user.byId.query", "query", "user.byId"],
    ["client.getUser.query", "query", "getUser"],
    ["client.admin.billing.invoice.byId.query", "query", "admin.billing.invoice.byId"],
    ["this.trpc.user.byId.query", "query", "user.byId"],
    ["trpc.post.list.useQuery", "query", "post.list"],
    ["trpc.post.list.useInfiniteQuery", "query", "post.list"],
    ["trpc.post.list.useSuspenseQuery", "query", "post.list"],
    ["trpc.post.list.useSuspenseInfiniteQuery", "query", "post.list"],
    ["trpc.post.list.usePrefetchQuery", "query", "post.list"],
    ["trpc.post.list.usePrefetchInfiniteQuery", "query", "post.list"],
    ["client.user.create.mutate", "mutation", "user.create"],
    ["trpc.user.create.useMutation", "mutation", "user.create"],
    ["client.onAdd.subscribe", "subscription", "onAdd"],
    ["trpc.onAdd.useSubscription", "subscription", "onAdd"],
  ])("classifies %s as network.rpc requesting the %s %s", (target, method, path) => {
    expect(classifyTrpcCall(makeCall({ target }), clientCtx)).toEqual({
      effectId: "network.rpc",
      confidence: "high",
      derivedBy: `effects-plugin:trpc:${method}:${path}`,
      request: { protocol: "trpc", method, path },
    })
  })

  it.each([
    ["trpc.post.list.queryOptions", "query", "post.list"],
    ["trpc.post.list.infiniteQueryOptions", "query", "post.list"],
    ["trpc.post.add.mutationOptions", "mutation", "post.add"],
    ["trpc.onAdd.subscriptionOptions", "subscription", "onAdd"],
  ])(
    "records the options %s builds as network.rpc at medium, requesting the %s %s",
    (target, method, path) => {
      expect(classifyTrpcCall(makeCall({ target }), clientCtx)).toEqual({
        effectId: "network.rpc",
        confidence: "medium",
        derivedBy: `effects-plugin:trpc:${method}:${path}`,
        request: { protocol: "trpc", method, path },
      })
    },
  )

  it("over-qualifies the path when the client sits behind a multi-segment receiver", () => {
    expect(
      classifyTrpcCall(makeCall({ target: "api.trpc.user.byId.query" }), clientCtx),
    ).toMatchObject({
      derivedBy: "effects-plugin:trpc:query:trpc.user.byId",
      request: { protocol: "trpc", method: "query", path: "trpc.user.byId" },
    })
  })

  it("records getClient.user.byId.query, reached through an expression, at medium", () => {
    expect(
      classifyTrpcCall(
        makeCall({ target: "getClient.user.byId.query", dynamicReceiver: true }),
        clientCtx,
      ),
    ).toEqual({
      effectId: "network.rpc",
      confidence: "medium",
      derivedBy: "effects-plugin:trpc:query:user.byId",
      request: { protocol: "trpc", method: "query", path: "user.byId" },
    })
  })

  it("records a path with a computed key at medium and requests no procedure", () => {
    expect(
      classifyTrpcCall(
        makeCall({ target: "handlers.<computed>.query", dynamicReceiver: true }),
        clientCtx,
      ),
    ).toEqual({
      effectId: "network.rpc",
      confidence: "medium",
      derivedBy: "effects-plugin:trpc:query:<computed>",
    })
  })
})

describe("classifyTrpcCall — a query on a procedure's chain", () => {
  it.each([
    ["procedure.input.query", "a client import", clientCtx],
    ["publicProcedure.input.query", "a client import", clientCtx],
    ["t.procedure.query", "a client import", clientCtx],
    ["protectedProcedure.use.input.query", "client and server imports", bothCtx],
    ["t.procedure.input.query", "client and server imports", bothCtx],
    ["this.adminProcedure.input.query", "client and server imports", bothCtx],
  ])(
    "declines %s in a file with %s — `query` is the router's own builder verb there",
    (target, _label, ctx) => {
      expect(classifyTrpcCall(makeCall({ target }), ctx)).toEqual({
        declined: "effects-plugin:trpc:procedure-query",
      })
    },
  )

  it("declines a router key named procedure, as a known limit", () => {
    expect(
      classifyTrpcCall(makeCall({ target: "client.procedure.list.query" }), clientCtx),
    ).toEqual({ declined: "effects-plugin:trpc:procedure-query" })
  })

  it.each([
    ["client.user.byId.query", "in a file that imports @trpc/server too"],
    ["myprocedure.input.query", "whose root only ends in procedure"],
    ["publicProcedures.list.query", "whose root ends in Procedures"],
    ["client.adminProcedure.list.query", "with a …Procedure name past the root"],
    ["client.clinic.procedure.byId.query", "with a procedure segment past the one after the root"],
    ["client.procedures.list.query", "whose segment after the root is procedures, not procedure"],
  ])("classifies %s as a client query, %s", (target) => {
    expect(classifyTrpcCall(makeCall({ target }), bothCtx)).toMatchObject({
      effectId: "network.rpc",
    })
  })

  it("returns null for a procedure's two-segment query, which no client call is either", () => {
    expect(classifyTrpcCall(makeCall({ target: "publicProcedure.query" }), bothCtx)).toBeNull()
  })

  it("leaves a procedure's other builder verbs to the client vocabulary, which spells none of them", () => {
    expect(
      classifyTrpcCall(makeCall({ target: "publicProcedure.input.mutation" }), bothCtx),
    ).toBeNull()
  })
})

describe("classifyTrpcCall — calls that are not a procedure call", () => {
  it.each([
    ["no import at all", []],
    ["only @trpc/server", [makeTrpcServerImport()]],
    [
      "unrelated libraries",
      [
        { source: "@prisma/client", symbols: ["PrismaClient"], line: 1, dynamic: false },
        { source: "rxjs", symbols: ["Observable"], line: 2, dynamic: false },
      ],
    ],
  ])("returns null in a file that imports %s instead of a tRPC client", (_label, imports) => {
    const ctx = makeCtx({ imports })
    for (const target of [
      "client.user.byId.query",
      "client.user.create.mutate",
      "client.onAdd.subscribe",
      "trpc.post.list.useQuery",
    ]) {
      expect(classifyTrpcCall(makeCall({ target }), ctx)).toBeNull()
    }
  })

  it.each([
    ["trpc.useUtils", "two segments"],
    ["client.query", "two segments"],
    ["query.foo", "two segments"],
    ["subscribe.now", "two segments"],
    ["query", "one segment"],
    ["this.client.query", "two segments once `this` is stripped"],
    ["this", "nothing once `this` is stripped"],
    ["utils.user.byId.invalidate", "the useUtils cache surface"],
    ["utils.user.byId.fetch", "the useUtils cache surface"],
    ["utils.post.all.ensureData", "the useUtils cache surface"],
    ["client.user.byId.query.then", "a promise continuation"],
    ["caller.user.byId", "a server-side caller, which has no terminal"],
  ])("returns null for %s — %s", (target) => {
    expect(classifyTrpcCall(makeCall({ target }), clientCtx)).toBeNull()
  })
})

describe("classifyTrpcCall — upstream contract violations", () => {
  const path = "src/pages/index.tsx"

  it.each([
    ["", "CallCandidate.target is empty"],
    ["client..user.query", 'CallCandidate.target "client..user.query" has empty segment(s)'],
    [".client.user.query", 'CallCandidate.target ".client.user.query" has empty segment(s)'],
    ["client.user.query.", 'CallCandidate.target "client.user.query." has empty segment(s)'],
  ])(
    "throws on the malformed target %j, naming itself and the file, before the import gate",
    (target, message) => {
      for (const imports of [[makeTrpcClientImport()], []]) {
        expect(() => classifyTrpcCall(makeCall({ target }), makeCtx({ imports, path }))).toThrow(
          `effects-trpc (${path}): ${message}`,
        )
      }
    },
  )

  it("throws on an import edge with an empty source rather than skipping it", () => {
    const brokenEdge = makeCtx({
      imports: [{ source: "", symbols: ["createTRPCClient"], line: 2, dynamic: false }],
      path,
    })
    expect(() =>
      classifyTrpcCall(makeCall({ target: "client.user.byId.query" }), brokenEdge),
    ).toThrow(`effects-trpc (${path}, line 2): ImportEdge.source is empty`)
  })

  it("leaves the CallCandidate and the ClassifyContext as it found them", () => {
    const { before, after } = classifyInputsAround(
      classifyTrpcCall,
      makeCall({ target: "client.user.create.mutate", argumentCount: 1 }),
      clientCtx,
    )
    expect(after).toEqual(before)
  })
})
