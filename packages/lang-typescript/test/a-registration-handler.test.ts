import { describe, expect, it } from "vitest"
import { callsOf, idsOf, normalizedOf, symbolOf, walkOf } from "./fixtures/ctx"

describe("a registration call's inline handler is its body", () => {
  it.each([
    [
      "an arrow",
      'app.post("/users", async (req, res) => { create(req.body) })',
      "ts:src/a.ts#app__post__$users__d0",
      ["create"],
    ],
    [
      "a function expression",
      'app.get("/x", function (req, res) { serve() })',
      "ts:src/a.ts#app__get__$x__d0",
      ["serve"],
    ],
    [
      "a handler behind a wrapper",
      'app.get("/x", (async (req) => { serve() }) as Handler)',
      "ts:src/a.ts#app__get__$x__d0",
      ["serve"],
    ],
    [
      "an expression-bodied handler",
      'app.get("/x", (req, res) => res.json(x))',
      "ts:src/a.ts#app__get__$x__d0",
      ["res.json"],
    ],
    [
      "every inline handler, in source order",
      "app.use(() => { first() }, () => { second() })",
      "ts:src/a.ts#app__use__d0",
      ["first", "second"],
    ],
    [
      "both handlers of a chained registration",
      'app.route("/x").get(() => { read() }).post(() => { write() })',
      "ts:src/a.ts#app__post__$x__d0",
      ["read", "write"],
    ],
    [
      "a chain with a wrapper standing in the middle",
      '(app.route("/x").get(() => { read() })).post(() => { write() })',
      "ts:src/a.ts#app__post__$x__d0",
      ["read", "write"],
    ],
    [
      "a call standing behind a member step",
      "app.use(() => { h0() }).router.get(() => { h1() })",
      "ts:src/a.ts#app__get__d0",
      ["h0", "h1"],
    ],
    [
      "an awaited registration",
      "await app.listen(() => { boot() })",
      "ts:src/a.ts#app__listen__d0",
      ["boot"],
    ],
    [
      "a registration whose promise `void` leaves unawaited",
      "void app.register(async (child) => { boot() })",
      "ts:src/a.ts#app__register__d0",
      ["boot"],
    ],
    [
      "a handler a listener call earlier in the chain is handed",
      'app.on(READY, () => { a() }).get("/y", (req, res) => { b() })',
      "ts:src/a.ts#app__get__$y__d0",
      ["a", "b"],
    ],
    [
      "a hook among the options beside the handler",
      'app.get("/x", { preHandler: async (req) => { guard() } }, async () => { serve() })',
      "ts:src/a.ts#app__get__$x__d0",
      ["guard", "serve"],
    ],
    [
      "a hook written as a method among the options",
      'app.get("/x", { async preHandler(req) { guard() } }, async () => { serve() })',
      "ts:src/a.ts#app__get__$x__d0",
      ["guard", "serve"],
    ],
    [
      "a hook in an array beside the handler",
      'app.get("/x", [auth, async () => { check() }], async () => { serve() })',
      "ts:src/a.ts#app__get__$x__d0",
      ["check", "serve"],
    ],
    [
      "a hook nested deeper in the options",
      'app.get("/x", { config: { keyOf: (req) => { key() } } }, async () => { serve() })',
      "ts:src/a.ts#app__get__$x__d0",
      ["key", "serve"],
    ],
    [
      "the functions among the options and the handlers in the order written, across a chain",
      'app.get("/a", { onRequest: () => { g() } }, () => { a() }).post("/b", () => { b() })',
      "ts:src/a.ts#app__post__$a__d0",
      ["g", "a", "b"],
    ],
  ])("walks %s", async (_label, source, id, targets) => {
    expect(await callsOf(source, id)).toEqual(targets)
  })

  it("reports the handler's rules as well as its calls", async () => {
    const source = 'app.get("/x", (req, res) => { if (!req.user) throw new E() })'

    expect((await walkOf(source, "ts:src/a.ts#app__get__$x__d0")).rules.map((r) => r.type)).toEqual(
      ["guard", "throw"],
    )
  })

  it.each([
    [
      "no function argument",
      "app.listen(3000)",
      "ts:src/a.ts#app__listen__d0",
      ["call-statement:app.listen"],
      ["app.listen"],
    ],
    [
      "a handler passed by name",
      'app.get("/x", handler)',
      "ts:src/a.ts#app__get__$x__d0",
      ["call-statement:app.get", "path-literal:/x"],
      ["app.get"],
    ],
    [
      "a handler whose body the parser only recovered",
      'app.get("/users", async (req, res) =>)',
      "ts:src/a.ts#app__get__$users__d0",
      ["call-statement:app.get", "path-literal:/users"],
      ["app.get"],
    ],
    [
      "a middleware it calls to build",
      "app.use(cors())",
      "ts:src/a.ts#app__use__cors__d0",
      ["call-statement:app.use", "argument-names:cors"],
      ["app.use", "cors"],
    ],
    [
      "a function deeper than an argument",
      "app.use(withAuth(() => { q() }))",
      "ts:src/a.ts#app__use__withAuth__d0",
      ["call-statement:app.use", "argument-names:withAuth"],
      ["app.use", "withAuth", "q"],
    ],
    [
      "a method a router shares with a client",
      "await prisma.user.delete({ where: { id: 1 } })",
      "ts:src/a.ts#prisma__delete__d0",
      ["call-statement:prisma.delete"],
      ["prisma.user.delete"],
    ],
    [
      "a comment after its `await`",
      "await /* reset */ prisma.user.delete({ where: { id: 1 } })",
      "ts:src/a.ts#prisma__delete__d0",
      ["call-statement:prisma.delete"],
      ["prisma.user.delete"],
    ],
  ])(
    "walks the call itself for a registration with %s, which defers nothing",
    async (_label, source, id, derivedBy, calls) => {
      expect((await symbolOf(source, id)).derivedBy).toEqual(derivedBy)
      expect(await callsOf(source, id)).toEqual(calls)
    },
  )

  it.each([
    ['app.get("/x", () => { a() })', "ts:src/a.ts#app__get__$x__d0", false],
    ["app.listen(3000)", "ts:src/a.ts#app__listen__d0", false],
    ["app.use(() => { a() }, () => { b() })", "ts:src/a.ts#app__use__d0", true],
    ['app.on(READY, () => { a() }).get("/y", () => { b() })', "ts:src/a.ts#app__get__$y__d0", true],
    [
      'app.get("/x", { schema: S, config: { a: 1 } }, () => { a() })',
      "ts:src/a.ts#app__get__$x__d0",
      false,
    ],
    [
      'app.get("/x", { preHandler: () => { a() } }, () => { b() })',
      "ts:src/a.ts#app__get__$x__d0",
      true,
    ],
  ])("writes the merged key on `%s` only for a second body", async (source, id, merged) => {
    expect("mergedDeclarations" in (await symbolOf(source, id))).toBe(merged)
  })
})

describe("a Fastify registration", () => {
  it.each([
    [
      'app.register(users, { prefix: "/users" })',
      "ts:src/a.ts#app__register__users__d0",
      ["call-statement:app.register", "argument-names:users"],
      ["app.register"],
    ],
    [
      'await app.register(async (child) => { child.get("/a", list) })',
      "ts:src/a.ts#app__register__d0",
      ["call-statement:app.register", "inline-handler"],
      ["child.get"],
    ],
    [
      'app.addHook("onRequest", authenticate)',
      "ts:src/a.ts#app__addHook__onRequest__d0",
      ["call-statement:app.addHook", "path-literal:onRequest"],
      ["app.addHook"],
    ],
    [
      "app.setErrorHandler((error, request, reply) => { report(error) })",
      "ts:src/a.ts#app__setErrorHandler__d0",
      ["call-statement:app.setErrorHandler", "inline-handler"],
      ["report"],
    ],
    [
      "app.setNotFoundHandler(notFound)",
      "ts:src/a.ts#app__setNotFoundHandler__notFound__d0",
      ["call-statement:app.setNotFoundHandler", "argument-names:notFound"],
      ["app.setNotFoundHandler"],
    ],
  ])("is a Symbol of its own: `%s`", async (source, id, derivedBy, calls) => {
    expect((await symbolOf(source, id)).derivedBy).toEqual(derivedBy)
    expect(await callsOf(source, id)).toEqual(calls)
  })
})

describe("a Hono registration", () => {
  it.each([
    [
      'app.on("PURGE", "/cache", (c) => { purge() })',
      "ts:src/a.ts#app__on__$cache__d0",
      ["call-statement:app.on", "path-literal:/cache", "inline-handler"],
      ["purge"],
    ],
    [
      'app.on(["PUT", "DELETE"], ["/a", "/b"], handler)',
      "ts:src/a.ts#app__on__handler__d0",
      ["call-statement:app.on", "argument-names:handler"],
      ["app.on"],
    ],
    [
      'const CACHE = "/cache"\napp.on("PURGE", CACHE, handler)',
      "ts:src/a.ts#app__on__CACHE$handler__d0",
      ["call-statement:app.on", "argument-names:CACHE$handler"],
      ["app.on"],
    ],
    [
      'app.on(["GET"], "*", handler)',
      "ts:src/a.ts#app__on_____d0",
      ["call-statement:app.on", "path-literal:*"],
      ["app.on"],
    ],
    [
      "app.onError((err, c) => { report(err) })",
      "ts:src/a.ts#app__onError__d0",
      ["call-statement:app.onError", "inline-handler"],
      ["report"],
    ],
    [
      "app.notFound(missing)",
      "ts:src/a.ts#app__notFound__missing__d0",
      ["call-statement:app.notFound", "argument-names:missing"],
      ["app.notFound"],
    ],
  ])("is a Symbol of its own: `%s`", async (source, id, derivedBy, calls) => {
    expect((await symbolOf(source, id)).derivedBy).toEqual(derivedBy)
    expect(await callsOf(source, id)).toEqual(calls)
  })

  it.each([
    'process.on("SIGTERM", () => shutdown())',
    '$(document).on("click", ".row", select)',
    'server.on("request", "/x")',
  ])("leaves an `on` that is handed no path and handler to `<module>`: `%s`", async (source) => {
    expect(await idsOf(source)).toEqual(["ts:src/a.ts#<module>"])
  })

  it("leaves an `on` handed a name a `let` binds to `<module>`, as it may hold anything by then", async () => {
    expect(await idsOf('let CACHE = "/cache"\napp.on("PURGE", CACHE, handler)')).toEqual([
      "ts:src/a.ts#<module>",
      "ts:src/a.ts#CACHE",
    ])
  })

  it("names an event listener earlier in the chain by its event, not by its listener", async () => {
    expect(await idsOf('emitter.on("ready", start).get(h)')).toEqual([
      "ts:src/a.ts#emitter__get__ready__d0",
    ])
  })
})

describe("a Koa registration", () => {
  it.each([
    [
      'router.del("/users/:id", (ctx) => { remove(ctx) })',
      "ts:src/a.ts#router__del__$users$Zid__d0",
      ["call-statement:router.del", "path-literal:/users/:id", "inline-handler"],
      ["remove"],
    ],
    [
      'router.del(["/a", "/b"], handler)',
      "ts:src/a.ts#router__del__handler__d0",
      ["call-statement:router.del", "argument-names:handler"],
      ["router.del"],
    ],
    [
      'router.redirect("/login", "/sign-in", 301)',
      "ts:src/a.ts#router__redirect__$login__d0",
      ["call-statement:router.redirect", "path-literal:/login"],
      ["router.redirect"],
    ],
    [
      'router.del("user.remove", "/:id", auth, list)',
      "ts:src/a.ts#router__del__user_remove__d0",
      ["call-statement:router.del", "path-literal:user.remove"],
      ["router.del"],
    ],
    [
      `router.del(\`\${BASE}/x\`, auth, list)`,
      "ts:src/a.ts#router__del__auth$list__d0",
      ["call-statement:router.del", "argument-names:auth$list"],
      ["router.del"],
    ],
    [
      'router.del(P + "/z", list)',
      "ts:src/a.ts#router__del__list__d0",
      ["call-statement:router.del", "argument-names:list"],
      ["router.del"],
    ],
  ])("is a Symbol of its own: `%s`", async (source, id, derivedBy, calls) => {
    expect((await symbolOf(source, id)).derivedBy).toEqual(derivedBy)
    expect(await callsOf(source, id)).toEqual(calls)
  })

  it.each([
    'cache.del("/users")',
    'cache.del("users", callback)',
    'cache.del("users", "/tmp")',
    `cache.del(\`user:\${id}\`, callback)`,
    'cache.del(PREFIX + "users", callback)',
    'response.redirect("/login")',
    'response.redirect(302, "/login")',
  ])(
    "leaves a `del` or a `redirect` that opens with no route to `<module>`: `%s`",
    async (source) => {
      expect(await idsOf(source)).toEqual(["ts:src/a.ts#<module>"])
    },
  )
})

describe("a registration Symbol is still described by the whole registration", () => {
  const ROUTE = (middleware: string): string =>
    `app.get("/users", ${middleware}async (req, res) => { res.json(1) })`
  const ID = "ts:src/a.ts#app__get__$users__d0"

  it("tells a route's middleware apart, which its body cannot", async () => {
    const bare = await normalizedOf(ROUTE(""), ID)
    const authed = await normalizedOf(ROUTE("authenticate, "), ID)
    const limited = await normalizedOf(ROUTE("rateLimit({ max: 5 }), "), ID)

    expect(bare).not.toBe(authed)
    expect(authed).not.toBe(limited)
  })

  it.each([
    ["an inline handler", ROUTE("")],
    ["a named one", 'app.get("/users", handler)'],
    ["one whose body the parser only recovered", 'app.get("/users", async (req, res) =>)'],
  ])("describes a registration with %s from the call", async (_label, source) => {
    expect((await normalizedOf(source, ID)).startsWith("(call_expression")).toBe(true)
  })
})

describe("the receiver of a registration", () => {
  it.each([
    ["an `as`", '(app as Express).get("/x", () => { read() })'],
    ["a non-null assertion", 'app!.get("/x", () => { read() })'],
    ["an `as` further up the chain", '(app as Express).router.get("/x", () => { read() })'],
    ["a non-null assertion further up the chain", 'app!.router.get("/x", () => { read() })'],
    [
      "a wrapper around a call rather than a receiver",
      "(app.route('/x') as R).get(() => { read() })",
    ],
  ])("is named through %s, the way a value is read through one", async (_label, source) => {
    expect(await callsOf(source, "ts:src/a.ts#app__get__$x__d0")).toEqual(["read"])
  })
})
