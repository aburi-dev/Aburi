import { call, effect, makeSymbol, symbolId } from "@aburi/test-support"
import type { EffectId, EndpointRequest, Symbol as IRSymbol, RouteDeclaration } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { matchEndpoints, reconstructRequestEdgesFromIR } from "../../src"

const CLIENT = "ts:web/form.ts#submit"

function client(
  requests: ReadonlyArray<Omit<EndpointRequest, "servedBy">>,
  id: string = CLIENT,
  effectIds: readonly EffectId[] = [],
): IRSymbol {
  return makeSymbol({
    id,
    name: id.slice(id.indexOf("#") + 1),
    effects: requests.map((request, index) =>
      effect({
        id: effectIds[index] ?? (request.protocol === "http" ? "network.http" : "network.rpc"),
        target: "fetch",
        plugin: "effects-fetch",
        line: index + 1,
        request,
      }),
    ),
  })
}

function server(id: string, calls: Record<string, string> = {}, dropped = false): IRSymbol {
  return makeSymbol({
    id,
    name: id.slice(id.indexOf("#") + 1),
    dropped,
    calls: Object.entries(calls).map(([target, resolved]) => call({ target, resolved })),
  })
}

function run(symbols: IRSymbol[], declarations: Record<string, RouteDeclaration[]>, match = true) {
  const sorted = [...symbols].sort((a, b) => (a.id < b.id ? -1 : 1))
  const routeDeclarations = new Map(
    Object.entries(declarations).map(([id, routes]) => [symbolId(id), routes]),
  )
  const result = matchEndpoints({ symbols: sorted, routeDeclarations, match })
  const byId = new Map(result.symbols.map((symbol) => [symbol.id as string, symbol]))
  return {
    ...result,
    routesOf: (id: string) => byId.get(id)?.routes,
    servedBy: (id: string = CLIENT) =>
      byId.get(id)?.effects.map((each) => each.request?.servedBy ?? null),
  }
}

const http = (method: string, path: string, extra: Partial<RouteDeclaration> = {}) =>
  ({ protocol: "http", method, path, ...extra }) as const

describe("matchEndpoints — composing routes", () => {
  const app = "ts:api/app.ts#<module>"
  const users = "ts:api/users.ts#router"
  const handler = "ts:api/users.ts#getUser"

  it("serves a router's routes under each path it is mounted at, on the Symbol that registers them", () => {
    const result = run([server(app, { users }), server(users), server(handler)], {
      [app]: [http("*", "/api", { mount: "users" }), http("*", "/v2", { mount: "users" })],
      [handler]: [http("GET", "/{id}", { on: "router" })],
    })
    expect(result.routesOf(handler)).toEqual([
      { protocol: "http", method: "GET", path: "/api/{id}" },
      { protocol: "http", method: "GET", path: "/v2/{id}" },
    ])
    expect(result.routesOf(app)).toBeUndefined()
    expect(result.routesOf(users)).toBeUndefined()
  })

  it("serves a route at its own path when the name it is registered on is no Symbol", () => {
    const result = run([server(handler)], {
      [handler]: [http("GET", "/{id}", { on: "missing" })],
    })
    expect(result.routesOf(handler)).toEqual([{ protocol: "http", method: "GET", path: "/{id}" }])
  })

  it("mounts nothing through a call that resolved to no Symbol", () => {
    const result = run([server(app), server(handler)], {
      [app]: [http("*", "/api", { mount: "users" })],
      [handler]: [http("GET", "/{id}")],
    })
    expect(result.routesOf(handler)).toEqual([{ protocol: "http", method: "GET", path: "/{id}" }])
  })

  it("follows no mount of two routers mounting each other through the other", () => {
    const root = "ts:api/root.ts#appRouter"
    const a = "ts:api/a.ts#a"
    const b = "ts:api/b.ts#b"
    const trpc = (path: string, extra: Partial<RouteDeclaration> = {}) =>
      ({ protocol: "trpc", method: "query", path, ...extra }) as const
    const declarations = {
      [a]: [trpc("b", { method: "*", mount: "b" }), trpc("x")],
      [b]: [trpc("a", { method: "*", mount: "a" }), trpc("y")],
    }
    const ring = run([server(a, { b }), server(b, { a })], declarations)
    expect([ring.routesOf(a), ring.routesOf(b)]).toEqual([undefined, undefined])

    const entered = run([server(root, { a }), server(a, { b }), server(b, { a })], {
      ...declarations,
      [root]: [trpc("r", { method: "*", mount: "a" })],
    })
    expect([entered.routesOf(a), entered.routesOf(b)]).toEqual([
      [{ protocol: "trpc", method: "query", path: "r.x" }],
      [{ protocol: "trpc", method: "query", path: "r.b.y" }],
    ])
  })

  it("writes no routes on a dropped Symbol", () => {
    const result = run([server(handler, {}, true)], { [handler]: [http("GET", "/x")] })
    expect(result.routesOf(handler)).toBeUndefined()
  })

  it("leaves a tRPC procedure no router serves without a route", () => {
    const procedure = "ts:api/procedures.ts#byId"
    const result = run([server(procedure)], {
      [procedure]: [{ protocol: "trpc", method: "query", path: "" }],
    })
    expect(result.routesOf(procedure)).toBeUndefined()
  })
})

describe("matchEndpoints — matching requests", () => {
  const exact = "ts:api/invoices.ts#list"
  const catchAll = "ts:api/fallback.ts#any"
  const other = "py:api/invoices.py#list"

  it("joins a request to the most specific routes, ties to each, and draws one edge per server", () => {
    const result = run(
      [
        client([{ protocol: "http", method: "GET", path: "/api/invoices" }]),
        server(exact),
        server(catchAll),
        server(other),
      ],
      {
        [exact]: [http("GET", "/api/invoices")],
        [other]: [http("*", "/api/invoices")],
        [catchAll]: [http("GET", "/api/{name...}")],
      },
    )
    expect(result.servedBy()).toEqual([[other, exact]])
    expect(result.dependencies).toEqual([
      { from: CLIENT, to: other, via: "http", direction: "outbound", effect: "network.http" },
      { from: CLIENT, to: exact, via: "http", direction: "outbound", effect: "network.http" },
    ])
  })

  it.each([
    ["a method no route serves", { protocol: "http", method: "DELETE", path: "/api/invoices" }],
    ["a path no route serves", { protocol: "http", method: "GET", path: "/api/users" }],
    ["a protocol no route serves", { protocol: "trpc", method: "query", path: "api.invoices" }],
  ] as const)("leaves a request to %s without servers or edges", (_, request) => {
    const result = run([client([request]), server(exact)], {
      [exact]: [http("GET", "/api/invoices")],
    })
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
  })

  it("matches a tRPC call to the procedure at its path, by family", () => {
    const router = "ts:api/router.ts#postRouter"
    const result = run(
      [
        client([
          { protocol: "trpc", method: "query", path: "post.byId" },
          { protocol: "trpc", method: "mutation", path: "post.byId" },
        ]),
        server(router),
      ],
      { [router]: [{ protocol: "trpc", method: "query", path: "post.byId" }] },
    )
    expect(result.servedBy()).toEqual([[router], null])
  })

  it("draws no edge from a Symbol to a route it serves itself", () => {
    const result = run([client([{ protocol: "http", method: "GET", path: "/health" }])], {
      [CLIENT]: [http("GET", "/health")],
    })
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
  })

  it("names the least effect among the requests that reach one server", () => {
    const result = run(
      [
        client(
          [
            { protocol: "http", method: "GET", path: "/api/invoices" },
            { protocol: "http", method: "*", path: "/api/invoices" },
          ],
          CLIENT,
          ["x-acme:call", "network.http"],
        ),
        server(exact),
      ],
      { [exact]: [http("GET", "/api/invoices")] },
    )
    expect(result.dependencies).toEqual([
      { from: CLIENT, to: exact, via: "http", direction: "outbound", effect: "network.http" },
    ])
    expect(reconstructRequestEdgesFromIR(result)).toEqual([
      { from: CLIENT, to: exact, line: 1 },
      { from: CLIENT, to: exact, line: 2 },
    ])
  })

  it("matches nothing with matching off, and still writes the routes", () => {
    const result = run(
      [client([{ protocol: "http", method: "GET", path: "/api/invoices" }]), server(exact)],
      { [exact]: [http("GET", "/api/invoices")] },
      false,
    )
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
    expect(result.routesOf(exact)).toEqual([
      { protocol: "http", method: "GET", path: "/api/invoices" },
    ])
  })

  it("matches nothing to a dropped Symbol's route", () => {
    const result = run(
      [
        client([{ protocol: "http", method: "GET", path: "/api/invoices" }]),
        server(exact, {}, true),
      ],
      { [exact]: [http("GET", "/api/invoices")] },
    )
    expect(result.servedBy()).toEqual([null])
  })
})
