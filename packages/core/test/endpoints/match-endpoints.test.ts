import { effect, makeSymbol, symbolId } from "@aburi/test-support"
import type {
  DeclaredProtocol,
  EffectId,
  EndpointRequest,
  Symbol as IRSymbol,
  RouteDeclaration,
  SymbolId,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { matchEndpoints, reconstructRequestEdgesFromIR } from "../../src"
import { referenceKey } from "../../src/callgraph"

const CLIENT = "ts:web/form.ts#submit"

function client(
  requests: ReadonlyArray<Omit<EndpointRequest, "servedBy">>,
  id: string = CLIENT,
  extra: { effectIds?: readonly EffectId[]; inTestFile?: boolean } = {},
): IRSymbol {
  return makeSymbol({
    id,
    name: id.slice(id.indexOf("#") + 1),
    ...(extra.inTestFile === true ? { inTestFile: true } : {}),
    effects: requests.map((request, index) =>
      effect({
        id:
          extra.effectIds?.[index] ??
          (request.protocol === "http" ? "network.http" : "network.rpc"),
        target: "fetch",
        plugin: "effects-fetch",
        line: index + 1,
        request,
      }),
    ),
  })
}

function server(id: string, extra: { dropped?: boolean; inTestFile?: boolean } = {}): IRSymbol {
  return makeSymbol({
    id,
    name: id.slice(id.indexOf("#") + 1),
    dropped: extra.dropped === true,
    ...(extra.inTestFile === true ? { inTestFile: true } : {}),
  })
}

/** By declaring Symbol: what each name its declarations are on, or mount, binds. */
type References = Record<string, Record<string, string>>

function run(
  symbols: IRSymbol[],
  declarations: Record<string, RouteDeclaration[]>,
  references: References = {},
  { match = true, holding = {} }: { match?: boolean; holding?: Record<string, string[]> } = {},
) {
  const sorted = [...symbols].sort((a, b) => (a.id < b.id ? -1 : 1))
  const routeDeclarations = new Map(
    Object.entries(declarations).map(([id, routes]) => [symbolId(id), routes]),
  )
  const resolved = new Map(
    Object.entries(references).map(([id, names]) => [
      symbolId(id),
      new Map<string, SymbolId>(Object.entries(names).map(([name, to]) => [name, symbolId(to)])),
    ]),
  )
  const classesHolding = new Map(
    Object.entries(holding).map(([id, classes]) => [symbolId(id), classes.map(symbolId)]),
  )
  const result = matchEndpoints({
    symbols: sorted,
    routeDeclarations,
    references: resolved,
    classesHolding,
    match,
  })
  const byId = new Map(result.symbols.map((symbol) => [symbol.id as string, symbol]))
  return {
    ...result,
    routesOf: (id: string) => byId.get(id)?.routes,
    pathsOf: (id: string) => byId.get(id)?.routes?.map((route) => route.path),
    servedBy: (id: string = CLIENT) =>
      byId.get(id)?.effects.map((each) => each.request?.servedBy ?? null),
  }
}

const get = (path: string, on?: string): RouteDeclaration => ({
  kind: "endpoint",
  protocol: "http",
  method: "GET",
  path,
  ...(on === undefined ? {} : { on }),
})
const mount = (name: string, path: string, on?: string): RouteDeclaration => ({
  kind: "mount",
  protocol: "http",
  path,
  name,
  ...(on === undefined ? {} : { on }),
})
const scope = (
  extra: { on?: string; root?: true; at?: readonly string[]; prefix?: string } = {},
): RouteDeclaration => ({
  kind: "scope",
  protocol: "http",
  ...extra,
})
const procedure = (path: string): RouteDeclaration => ({
  kind: "endpoint",
  protocol: "trpc",
  method: "query",
  path,
})
const trpcMount = (name: string, path: string): RouteDeclaration => ({
  kind: "mount",
  protocol: "trpc",
  path,
  name,
})
const trpcScope = (root?: true): RouteDeclaration => ({
  kind: "scope",
  protocol: "trpc",
  ...(root === undefined ? {} : { root }),
})

describe("matchEndpoints: composing routes", () => {
  const APP = "ts:api/app.ts#app"
  const APP_MODULE = "ts:api/app.ts#<module>"
  const USERS = "ts:api/users.ts#router"
  const USERS_MODULE = "ts:api/users.ts#<module>"
  const lineup = [server(APP), server(APP_MODULE), server(USERS), server(USERS_MODULE)]
  const DROPPED = "ts:api/dropped.ts#<module>"
  const http = (path: string) => [scope({ root: true }), get(path)]
  const appRoot = { [APP]: [scope({ root: true })] }
  const usersRouter = { [USERS]: [scope()], [USERS_MODULE]: [get("/{id}", "router")] }
  const bound = { [APP_MODULE]: { app: APP, users: USERS }, [USERS_MODULE]: { router: USERS } }

  it("serves a router's routes under each path the app mounts it at, on the Symbol registering them", () => {
    const result = run(
      lineup,
      {
        ...appRoot,
        ...usersRouter,
        [APP_MODULE]: [mount("users", "/api", "app"), mount("users", "/v2", "app")],
      },
      bound,
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["/api/{id}", "/v2/{id}"])
    expect([result.routesOf(APP_MODULE), result.routesOf(USERS)]).toEqual([undefined, undefined])
  })

  it("joins the prefixes of routers mounted within routers", () => {
    const API = "ts:api/api.ts#api"
    const API_MODULE = "ts:api/api.ts#<module>"
    const result = run(
      [...lineup, server(API), server(API_MODULE)],
      {
        ...appRoot,
        ...usersRouter,
        [API]: [scope()],
        [APP_MODULE]: [mount("api", "/api", "app")],
        [API_MODULE]: [mount("users", "/users", "api")],
      },
      { ...bound, [APP_MODULE]: { app: APP, api: API }, [API_MODULE]: { api: API, users: USERS } },
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["/api/users/{id}"])
  })

  it.each([
    ["the application's router, which it serves where the application does", false, ["/api/{id}"]],
    ["a router of the tests", true, ["/api/{id}", "/{id}"]],
  ])("reads a mount a test file writes of %s", (_, inTestFile, paths) => {
    const TEST = "ts:test/users.test.ts#app"
    const TEST_MODULE = "ts:test/users.test.ts#<module>"
    const result = run(
      [
        server(APP),
        server(APP_MODULE),
        server(USERS, { inTestFile }),
        server(USERS_MODULE, { inTestFile }),
        server(TEST, { inTestFile: true }),
        server(TEST_MODULE, { inTestFile: true }),
      ],
      {
        ...appRoot,
        ...usersRouter,
        [APP_MODULE]: [mount("users", "/api", "app")],
        [TEST]: [scope({ root: true })],
        [TEST_MODULE]: [mount("users", "/", "app")],
      },
      { ...bound, [TEST_MODULE]: { app: TEST, users: USERS } },
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(paths)
  })

  it.each<[string, RouteDeclaration[], References]>([
    ["no mount reaches", [], {}],
    ["a mount reaches through a name that binds nothing", [mount("users", "/api", "app")], {}],
  ])("serves a router under a prefix no file says where %s", (_, declared, references) => {
    const result = run(
      lineup,
      { ...appRoot, ...usersRouter, [APP_MODULE]: declared },
      { [APP_MODULE]: { app: APP, ...references }, [USERS_MODULE]: { router: USERS } },
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["*/{id}"])
  })

  it("serves a router mounted at a prefix the file does not say there, and at each other mount", () => {
    const result = run(
      lineup,
      {
        ...appRoot,
        ...usersRouter,
        [APP_MODULE]: [mount("users", "*/", "app"), mount("users", "/v2", "app")],
      },
      bound,
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["*/{id}", "/v2/{id}"])
  })

  it("serves an app's own routes at the root", () => {
    const result = run(lineup, { ...appRoot, [APP_MODULE]: [get("/health", "app")] }, bound)
    expect(result.pathsOf(APP_MODULE)).toEqual(["/health"])
  })

  it.each([
    ["binds no Symbol", { [USERS_MODULE]: {} }],
    ["binds a Symbol no plugin declares a router or an app", { [USERS_MODULE]: { router: USERS } }],
  ])("serves no route registered on a name that %s", (_, references) => {
    const result = run(lineup, { [USERS_MODULE]: [get("/{id}", "router")] }, references)
    expect(result.routesOf(USERS_MODULE)).toBeUndefined()
  })

  it("serves a route a Symbol declares on no name in its own scope", () => {
    const handler = "ts:api/handler.ts#GET"
    const result = run([server(handler)], { [handler]: [scope({ root: true }), get("/x")] })
    expect(result.pathsOf(handler)).toEqual(["/x"])
  })

  it("serves what a router mounts past a catch-all under a prefix no file says", () => {
    const result = run(
      lineup,
      { ...appRoot, ...usersRouter, [APP_MODULE]: [mount("users", "/files/{rest...}", "app")] },
      bound,
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["*/{id}"])
  })

  it("follows no mount of two routers mounting each other through the other", () => {
    const root = "ts:api/root.ts#appRouter"
    const a = "ts:api/a.ts#a"
    const b = "ts:api/b.ts#b"
    const ringed = {
      [a]: [trpcScope(), trpcMount("b", "b"), procedure("x")],
      [b]: [trpcScope(), trpcMount("a", "a"), procedure("y")],
    }
    const names = { [a]: { b }, [b]: { a } }
    const ring = run([server(a), server(b)], ringed, names)
    expect([ring.routesOf(a), ring.routesOf(b)]).toEqual([undefined, undefined])

    const entered = run(
      [server(root), server(a), server(b)],
      { ...ringed, [root]: [trpcScope(true), trpcMount("a", "r")] },
      { ...names, [root]: { a } },
    )
    expect([entered.routesOf(a), entered.routesOf(b)]).toEqual([
      [{ protocol: "trpc", method: "query", path: "r.x" }],
      [{ protocol: "trpc", method: "query", path: "r.b.y" }],
    ])
  })

  it("serves an HTTP ring no mount enters under a prefix no file says", () => {
    const a = "ts:api/a.ts#a"
    const b = "ts:api/b.ts#b"
    const result = run(
      [server(a), server(b)],
      { [a]: [scope(), mount("b", "/b"), get("/x")], [b]: [scope(), mount("a", "/a"), get("/y")] },
      { [a]: { b }, [b]: { a } },
    )
    expect([result.pathsOf(a), result.pathsOf(b)]).toEqual([["*/x"], ["*/y"]])
  })

  it.each([
    ["a root", scope({ root: true }), "/api/books/{id}"],
    ["no root", scope(), "*/api/books/{id}"],
  ])(
    "places what a ring member reached through the ring alone mounts as the member is placed, with %s",
    (_label, appScope, path) => {
      const app = "ts:api/app.ts#app"
      const view = "ts:api/app.ts#v1"
      const books = "ts:api/books.ts#books"
      const result = run(
        [server(app), server(view), server(books)],
        {
          [app]: [appScope, mount("v1", "/"), mount("books", "/api/books")],
          [view]: [mount("app", "/")],
          [books]: [scope({ root: true }), get("/{id}")],
        },
        { [app]: { v1: view, books }, [view]: { app } },
      )
      expect(result.pathsOf(books)).toEqual([path])
    },
  )

  describe("for a scope under a prefix of its own", () => {
    const APP = "py:main.py#app"
    const USERS = "py:users.py#router"
    const under = (prefix: string, mounts: RouteDeclaration[]) =>
      run(
        [server(APP), server(USERS)],
        { [APP]: [scope({ root: true }), ...mounts], [USERS]: [scope({ prefix }), get("/{id}")] },
        { [APP]: { router: USERS } },
      ).pathsOf(USERS)

    it.each<[string, string, RouteDeclaration[], string[]]>([
      [
        "each mount's path",
        "/users",
        [mount("router", "/a"), mount("router", "/b")],
        ["/a/users/{id}", "/b/users/{id}"],
      ],
      ["a path no file says, unmounted", "/users", [], ["*/users/{id}"]],
      [
        "no mount's path, where the file does not say it",
        "*/",
        [mount("router", "/a")],
        ["*/{id}"],
      ],
      [
        "nothing, where the mount's path stands in for it",
        "/users",
        [
          {
            kind: "mount",
            protocol: "http",
            path: "/people",
            name: "router",
            replacesPrefix: true,
          },
        ],
        ["/people/{id}"],
      ],
    ])("writes the prefix after %s", (_, prefix, mounts, paths) => {
      expect(under(prefix, mounts)).toEqual(paths)
    })

    it("leads a root scope's own routes, and what it mounts", () => {
      const { pathsOf } = run(
        [server(APP), server(USERS)],
        {
          [APP]: [scope({ root: true, prefix: "/v1" }), get("/health"), mount("router", "/users")],
          [USERS]: [scope(), get("/")],
        },
        { [APP]: { router: USERS } },
      )
      expect([pathsOf(APP), pathsOf(USERS)]).toEqual([["/v1/health"], ["/v1/users"]])
    })
  })

  describe("for an endpoint registered with what answers it", () => {
    const APP = "go:main.go#setup"
    const SHOW = "go:users.go#Show"
    const registered = (method: string, path: string): RouteDeclaration => ({
      kind: "endpoint",
      protocol: "http",
      method,
      path,
      handler: "users.Show",
    })

    it("serves it from the handler, within the scope it is registered in", () => {
      const { routesOf } = run(
        [server(APP), server(SHOW)],
        { [APP]: [scope({ root: true }), registered("GET", "/users/{id}")] },
        { [APP]: { "users.Show": SHOW } },
      )
      expect(routesOf(SHOW)).toEqual([{ protocol: "http", method: "GET", path: "/users/{id}" }])
      expect(routesOf(APP)).toBeUndefined()
    })

    it.each<[string, References, boolean]>([
      ["names no kept Symbol", {}, false],
      ["is the application's, registered by a test", { [APP]: { "users.Show": SHOW } }, true],
    ])(
      "serves it from the Symbol registering it where the handler %s",
      (_, references, inTestFile) => {
        const { pathsOf } = run(
          [server(APP, { inTestFile }), server(SHOW)],
          { [APP]: [scope({ root: true }), registered("GET", "/users/{id}")] },
          references,
        )
        expect([pathsOf(APP), pathsOf(SHOW)]).toEqual([["/users/{id}"], undefined])
      },
    )

    it.each<[string, Partial<IRSymbol>, string[] | undefined]>([
      [
        "the class it is a member of, which inherits it from a package",
        { kind: "class" },
        ["/users"],
      ],
      ["no Symbol it is a member of that is no class", { kind: "const" }, undefined],
    ])("serves it from %s", (_, viewset, paths) => {
      const VIEWS = "py:views.py#Users"
      const { pathsOf } = run(
        [server(APP), { ...server(VIEWS), ...viewset }],
        {
          [APP]: [
            scope({ root: true }),
            {
              kind: "endpoint",
              protocol: "http",
              method: "GET",
              path: "/users",
              handler: "views.Users.list",
            },
          ],
        },
        { [APP]: { "views.Users": VIEWS } },
      )
      expect(pathsOf(VIEWS)).toEqual(paths)
    })

    it("tells handlers spelled alike apart by the values they are read off", () => {
      const LIST = "go:orders.go#Orders.List"
      const held = (path: string, receiverType: string): RouteDeclaration => ({
        kind: "endpoint",
        protocol: "http",
        method: "GET",
        path,
        handler: "h.List",
        receiverType,
      })
      const { pathsOf } = run(
        [server(APP), server(SHOW), server(LIST)],
        { [APP]: [scope({ root: true }), held("/users", "Users"), held("/orders", "Orders")] },
        {
          [APP]: {
            [referenceKey({ name: "h.List", receiverType: "Users" })]: SHOW,
            [referenceKey({ name: "h.List", receiverType: "Orders" })]: LIST,
          },
        },
      )
      expect([pathsOf(SHOW), pathsOf(LIST), pathsOf(APP)]).toEqual([
        ["/users"],
        ["/orders"],
        undefined,
      ])
    })

    it("serves what the handler says it answers where it is registered for any method", () => {
      const declared = [scope({ at: [] }), get("/")]
      const { routesOf } = run(
        [server(APP), server(SHOW)],
        { [APP]: [scope({ root: true }), registered("*", "/users")], [SHOW]: declared },
        { [APP]: { "users.Show": SHOW } },
      )
      expect(routesOf(SHOW)).toEqual([{ protocol: "http", method: "GET", path: "/users" }])
      expect(routesOf(APP)).toBeUndefined()
    })

    it("serves a scope no route is read of itself, where it is registered for any method", () => {
      const { routesOf, pathsOf } = run(
        [server(APP), server(SHOW)],
        { [APP]: [scope({ root: true }), registered("*", "/proxy")], [SHOW]: [scope({ at: [] })] },
        { [APP]: { "users.Show": SHOW } },
      )
      expect(routesOf(SHOW)).toEqual([{ protocol: "http", method: "*", path: "/proxy" }])
      expect(pathsOf(APP)).toBeUndefined()
    })

    it("serves a handler that says what it answers nowhere, where nothing registers it", () => {
      const { symbols } = run([server(SHOW)], { [SHOW]: [scope({ at: [] }), get("/")] })
      expect(symbols[0]).toMatchObject({ unplacedRoutes: true })
      expect(symbols[0]?.routes).toBeUndefined()
    })
  })

  describe("for an endpoint a class's member serves", () => {
    const BASE = "ts:api/base.ts#Crud"
    const LIST = "ts:api/base.ts#Crud.list"
    const CATS = "ts:api/cats.ts#CatsController"
    const DOGS = "ts:api/dogs.ts#DogsController"
    const list: RouteDeclaration = {
      kind: "endpoint",
      protocol: "http",
      method: "GET",
      path: "/list",
      member: true,
    }

    it("serves it at each path of each class whose instances have the member", () => {
      const result = run(
        [server(BASE), server(LIST), server(CATS), server(DOGS)],
        {
          [LIST]: [list],
          [CATS]: [scope({ at: ["*/cats", "*/felines"] })],
          [DOGS]: [scope({ at: ["*/dogs"] })],
        },
        {},
        { holding: { [LIST]: [CATS, DOGS] } },
      )
      expect(result.pathsOf(LIST)).toEqual(["*/cats/list", "*/dogs/list", "*/felines/list"])
      expect(result.pathsOf(CATS)).toBeUndefined()
    })

    it("serves it where a mount reaches the class too", () => {
      const result = run(
        [server("ts:api/app.ts#app"), server(LIST), server(CATS)],
        {
          "ts:api/app.ts#app": [scope({ root: true }), mount("cats", "/v2")],
          [LIST]: [list],
          [CATS]: [scope({ at: ["/cats"] })],
        },
        { "ts:api/app.ts#app": { cats: CATS } },
        { holding: { [LIST]: [CATS] } },
      )
      expect(result.pathsOf(LIST)).toEqual(["/cats/list", "/v2/list"])
    })

    it.each([
      ["no class that says where it is served has it", {}, {}],
      ["the class that has it says nothing of where it is served", { [CATS]: [scope()] }, {}],
      [
        "the class that has it is dropped",
        { [CATS]: [scope({ at: ["*/cats"] })] },
        { dropped: true },
      ],
      [
        "the class that has it serves another protocol",
        { [CATS]: [{ kind: "scope", protocol: "trpc", at: ["cats"] } as const] },
        {},
      ],
    ])("serves it nowhere where %s", (_, declared, extra) => {
      const result = run(
        [server(LIST), server(CATS, extra)],
        { [LIST]: [list], ...declared },
        {},
        { holding: { [LIST]: [CATS] } },
      )
      expect(result.pathsOf(LIST)).toBeUndefined()
    })
  })

  it("composes nothing a dropped Symbol declares", () => {
    const result = run(
      [server(APP), server(APP_MODULE, { dropped: true }), server(USERS), server(USERS_MODULE)],
      { ...appRoot, ...usersRouter, [APP_MODULE]: [mount("users", "/api", "app")] },
      bound,
    )
    expect(result.pathsOf(USERS_MODULE)).toEqual(["*/{id}"])
    expect(result.routesOf(APP_MODULE)).toBeUndefined()
  })

  it("leaves a tRPC procedure no router serves without a route", () => {
    const byId = "ts:api/procedures.ts#byId"
    const router = "ts:api/router.ts#postRouter"
    const result = run([server(byId), server(router)], {
      [byId]: [{ kind: "endpoint", protocol: "trpc", method: "query", path: "" }],
      [router]: [trpcScope(), procedure("list")],
    })
    expect([result.routesOf(byId), result.routesOf(router)]).toEqual([undefined, undefined])
  })

  const POST = "ts:api/post.ts#postRouter"
  const ROOT = "ts:api/root.ts#appRouter"
  const mountedPost = {
    [POST]: [trpcScope(), procedure("byId")],
    [ROOT]: [trpcScope(true), trpcMount("post", "post")],
  }
  it.each<[string, string, Record<string, RouteDeclaration[]>, References, true | undefined]>([
    ["a route on a name the file binds to nothing", USERS_MODULE, usersRouter, {}, true],
    [
      "a route on a name that binds no router",
      USERS_MODULE,
      { [USERS_MODULE]: [get("/{id}", "router")] },
      bound,
      true,
    ],
    [
      "a tRPC procedure no root reaches",
      POST,
      { [POST]: [trpcScope(), procedure("byId")] },
      {},
      true,
    ],
    ["one placed and one not", APP, { [APP]: [...http("/a"), get("/b", "router")] }, {}, true],
    ["a route under a prefix no file says", USERS_MODULE, usersRouter, bound, undefined],
    ["a route placed through its mount", POST, mountedPost, { [ROOT]: { post: POST } }, undefined],
    [
      "a mount of nothing the file binds",
      APP,
      { [APP]: [scope(), mount("x", "/x")] },
      {},
      undefined,
    ],
    ["a dropped Symbol's route", DROPPED, { [DROPPED]: [get("/{id}", "router")] }, {}, undefined],
  ])("says whether a route was placed nowhere: %s", (_, id, declarations, references, unplaced) => {
    const symbols = [...lineup, server(POST), server(ROOT), server(DROPPED, { dropped: true })]
    const result = run(symbols, declarations, references)
    expect(result.symbols.find((symbol) => symbol.id === id)?.unplacedRoutes).toBe(unplaced)
  })
})

describe("matchEndpoints: matching requests", () => {
  const exact = "ts:api/invoices.ts#list"
  const catchAll = "ts:api/fallback.ts#any"
  const other = "py:api/invoices.py#list"
  const http = (method: string, path: string): RouteDeclaration[] => [
    scope({ root: true }),
    { kind: "endpoint", protocol: "http", method, path },
  ]
  const request = (path: string, method = "GET", protocol: DeclaredProtocol = "http") =>
    ({ protocol, method, path }) as const

  it("joins a request to the most specific routes, ties to each, and draws one edge per server", () => {
    const result = run(
      [client([request("/api/invoices")]), server(exact), server(catchAll), server(other)],
      {
        [exact]: http("GET", "/api/invoices"),
        [other]: http("*", "/api/invoices"),
        [catchAll]: http("GET", "/api/{name...}"),
      },
    )
    expect(result.servedBy()).toEqual([[other, exact]])
    expect(result.dependencies).toEqual([
      { from: CLIENT, to: other, via: "http", direction: "outbound", effect: "network.http" },
      { from: CLIENT, to: exact, via: "http", direction: "outbound", effect: "network.http" },
    ])
  })

  it.each([
    ["/api/users/42", ["{id}"]],
    ["/api/users/*", ["{id}"]],
    ["/api/users/me", ["me"]],
    ["/api/users/42/posts", ["{rest...}"]],
    ["/api/items*", ["items", "items-export"]],
  ])("joins %s to the routes ending %j alone", (path, ends) => {
    const routes = ["{id}", "{rest...}", "me", "search", "items", "items-export"]
    const id = (end: string) => `ts:api/routes.ts#r${routes.indexOf(end)}`
    const declared = Object.fromEntries(
      routes.map((end) => [
        id(end),
        http("GET", end.startsWith("items") ? `/api/${end}` : `/api/users/${end}`),
      ]),
    )
    const result = run([client([request(path)]), ...routes.map((end) => server(id(end)))], {
      ...declared,
      [id("items")]: http("GET", "/api/items"),
    })
    expect(result.servedBy()).toEqual([ends.map(id).sort()])
  })

  const fallback = "ts:api/fallback.ts#rest"
  const rest = (path: string): RouteDeclaration[] => [
    scope({ root: true }),
    { kind: "endpoint", protocol: "http", method: "*", path, fallback: true },
  ]

  it.each<[string, string, string, RouteDeclaration[], string[]]>([
    [
      "the method another names",
      "GET",
      "/api/items/{slug}",
      http("GET", "/api/items/{id}"),
      [exact],
    ],
    [
      "a method no other names",
      "PUT",
      "/api/items/{id}",
      http("GET", "/api/items/{id}"),
      [fallback],
    ],
    [
      "a method the source does not say",
      "*",
      "/api/items/{id}",
      http("GET", "/api/items/{id}"),
      [fallback, exact],
    ],
    [
      "beside one that runs whatever the method",
      "GET",
      "/api/items/{id}",
      http("*", "/api/items/{id}"),
      [fallback, exact],
    ],
    [
      "at another path as close",
      "GET",
      "/api/{kind}/42",
      http("GET", "/api/items/{id}"),
      [exact, fallback],
    ],
  ])("asks a fallback for %s", (_, method, path, others, servers) => {
    const result = run(
      [client([request("/api/items/42", method)]), server(exact), server(fallback)],
      { [exact]: others, [fallback]: rest(path) },
    )
    expect(result.servedBy()).toEqual([[...servers].sort()])
  })

  it("records a fallback as one, and a Symbol that answers there both ways as none", () => {
    const both: RouteDeclaration[] = [...rest("/a"), ...http("*", "/a"), ...rest("/a")]
    const result = run([server(exact), server(fallback)], {
      [exact]: both,
      [fallback]: rest("/a"),
    })
    expect([result.routesOf(exact), result.routesOf(fallback)]).toEqual([
      [{ protocol: "http", method: "*", path: "/a" }],
      [{ protocol: "http", method: "*", path: "/a", fallback: true }],
    ])
  })

  it("joins a request to a router no mount places only through the segments its routes write", () => {
    const router = "ts:api/users.ts#router"
    const byId = "ts:api/users.ts#byId"
    const posts = "ts:api/users.ts#posts"
    const result = run(
      [
        client([request("/health"), request("/api/users/1"), request("/api/users/1/posts")]),
        server(router),
        server(byId),
        server(posts),
      ],
      {
        [router]: [scope()],
        [byId]: [get("/{id}", "router")],
        [posts]: [get("/{id}/posts", "router")],
      },
      { [byId]: { router }, [posts]: { router } },
    )
    expect(result.pathsOf(byId)).toEqual(["*/{id}"])
    expect(result.servedBy()).toEqual([null, null, [posts]])
  })

  it.each([
    ["a method no route serves", request("/api/invoices", "DELETE")],
    ["a method spelt in another case", request("/api/invoices", "get")],
    ["a path no route serves", request("/api/users")],
    ["a protocol no route serves", request("api.invoices", "query", "trpc")],
  ])("leaves a request to %s without servers or edges", (_, sent) => {
    const result = run([client([sent]), server(exact)], { [exact]: http("GET", "/api/invoices") })
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
  })

  it("matches a tRPC call to the procedure at its path, by family", () => {
    const router = "ts:api/router.ts#postRouter"
    const result = run(
      [
        client([request("post.byId", "query", "trpc"), request("post.byId", "mutation", "trpc")]),
        server(router),
      ],
      { [router]: [trpcScope(true), procedure("post.byId")] },
    )
    expect(result.servedBy()).toEqual([[router], null])
  })

  it("draws no edge from a Symbol to a route it serves itself, nor to a looser one past it", () => {
    const result = run([client([request("/health")]), server(catchAll)], {
      [CLIENT]: http("GET", "/health"),
      [catchAll]: http("GET", "/{rest...}"),
    })
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
  })

  it("serves a request a test file sends from a test file's route, and no other", () => {
    const testServer = "ts:api/invoices.test.ts#mock"
    const declared = { [testServer]: http("GET", "/api/invoices") }
    const production = run(
      [client([request("/api/invoices")]), server(testServer, { inTestFile: true })],
      declared,
    )
    expect(production.servedBy()).toEqual([null])
    const marked = run(
      [client([request("/api/invoices")]), { ...server(testServer), testCode: true }],
      declared,
    )
    expect(marked.servedBy()).toEqual([null])
    const fromTest = run(
      [
        client([request("/api/invoices")], CLIENT, { inTestFile: true }),
        server(testServer, { inTestFile: true }),
      ],
      declared,
    )
    expect(fromTest.servedBy()).toEqual([[testServer]])
  })

  it("names the least effect among the requests that reach one server", () => {
    const result = run(
      [
        client([request("/api/invoices"), request("/api/invoices", "*")], CLIENT, {
          effectIds: ["x-acme:call", "network.http"],
        }),
        server(exact),
      ],
      { [exact]: http("GET", "/api/invoices") },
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
      [client([request("/api/invoices")]), server(exact)],
      { [exact]: http("GET", "/api/invoices") },
      {},
      { match: false },
    )
    expect(result.servedBy()).toEqual([null])
    expect(result.dependencies).toEqual([])
    expect(result.pathsOf(exact)).toEqual(["/api/invoices"])
  })

  it("matches nothing to a dropped Symbol's route", () => {
    const result = run([client([request("/api/invoices")]), server(exact, { dropped: true })], {
      [exact]: http("GET", "/api/invoices"),
    })
    expect(result.servedBy()).toEqual([null])
  })
})
