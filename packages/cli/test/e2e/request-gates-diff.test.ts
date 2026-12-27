import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import type { FailOnScope } from "../../src"
import { type Files, saidOfEdit } from "./request-gates"

const workspace = useScratchWorkspace("request-gates")

/** What the tripped gate says of an edit from `before` to `after`, or null where none trips. */
const said = (failOn: string, before: Files, after: Files, scope?: FailOnScope) =>
  saidOfEdit(workspace, failOn, before, after, scope)

const EXPRESS = [
  'import express from "express"',
  'import { audit, drop, list, requireUser } from "./handlers"',
  "const app = express()",
]
const HONO = [
  'import { Hono } from "hono"',
  'import { audit, drop, list, requireUser } from "./handlers"',
]
const FASTIFY = [
  'import Fastify from "fastify"',
  'import { drop, list, requireUser } from "./handlers"',
  "const app = Fastify()",
]
const TRPC = [
  'import { initTRPC } from "@trpc/server"',
  "const t = initTRPC.create()",
  "const protectedProcedure = t.procedure.use(({ ctx, next }) => { if (!ctx.user) throw new Error('no'); return next() })",
]
const INLINE_GUARD =
  "app.use((req, _res, next) => { if (!req.user) throw new Error('no'); next() })"
const INLINE_LOGGER = "app.use((req, _res, next) => { console.log(req.url); next() })"
const inlineHook = (hook: string) =>
  `app.addHook("${hook}", async (req) => { if (!req.user) throw new Error('no') })`
const APPLY_AUTH = [
  'import type { Express } from "express"',
  'import { requireUser } from "./handlers"',
  "export function applyAuth(app: Express) { app.use(requireUser) }",
]
const HOOKING_PLUGIN = [
  'import type { FastifyInstance } from "fastify"',
  'import { requireUser } from "./handlers"',
  "export async function auth(app: FastifyInstance) {",
  '  app.addHook("onRequest", requireUser)',
  "}",
]
/** A plugin that loads a package's plugin, and hooks nothing itself. */
const SECURING_PLUGIN = [
  'import type { FastifyInstance } from "fastify"',
  'import helmet from "@fastify/helmet"',
  "export default async function secure(app: FastifyInstance) { app.register(helmet) }",
]
const DECORATING_PLUGIN = [
  'import fp from "fastify-plugin"',
  'export const db = fp(async (app) => { app.decorate("db", 1) })',
]
const usersPlugin = (...registered: string[]) => [
  'import type { FastifyInstance } from "fastify"',
  'import { list, requireUser } from "./handlers"',
  "export async function users(app: FastifyInstance) {",
  ...registered,
  '  app.get("/users", list)',
  "}",
]
const loadingUsers = (...registered: string[]) => [
  'import { users } from "./users"',
  ...FASTIFY,
  ...registered,
]
const fastifyFactory = (...registered: string[]) => [
  'import Fastify from "fastify"',
  'import { requireUser } from "./handlers"',
  'import { users } from "./users"',
  "export function build() {",
  "  const app = Fastify()",
  ...registered,
  '  app.register(users, { prefix: "/v1" })',
  "  return app",
  "}",
]
const koaUsers = (...registered: string[]) => [
  'import Router from "@koa/router"',
  'import { audit, list, requireUser } from "./handlers"',
  'export const users = new Router({ prefix: "/users" })',
  ...registered,
]
const koaApp = (...used: string[]) => [
  'import Koa from "koa"',
  'import { audit, requireUser } from "./handlers"',
  'import { users } from "./users"',
  "const app = new Koa()",
  ...used,
  "app.use(users.routes())",
]
const onAstro = (file: string, ...lines: string[]): Files => ({
  "src/pages/api/users.ts": ["export const GET = async () => new Response('[]')"],
  [file]: [
    'import { sequence } from "astro:middleware"',
    'import { defineAction } from "astro:actions"',
    'import { audit, withUser } from "@/lib/auth"',
    ...lines,
  ],
})
const inNextRoute = (handler: string): Files => ({
  "app/api/users/route.ts": ['import { withUser } from "@/auth"', `export const GET = ${handler}`],
})
const inPageActions = (actions: string): Files => ({
  "src/routes/users/+page.server.ts": [
    'import { withUser } from "$lib/auth"',
    `export const actions = { ${actions} }`,
  ],
})
const USERS_ROUTER = [
  'import { Router } from "express"',
  'import { list, requireUser } from "./handlers"',
  "export const users = Router()",
  'users.get("/users", list)',
]
const ADMIN_APP = [
  'import express from "express"',
  'import { list, requireUser } from "./handlers"',
  "const admin = express()",
]
const EXPRESS_ALONE = ['import express from "express"', "const app = express()"]
const GUARD_FUNCTION =
  "export function checkUser(req, res, next) { if (!req.user) throw new Error('no'); next() }"
const ADMIN_ROUTER = [
  'import { Router } from "express"',
  'import { list, requireUser } from "./handlers"',
  "export const admin = Router()",
  "admin.use(requireUser)",
  'admin.get("/users", list)',
]
const inApp = (...lines: string[]): Files => ({ "src/app.ts": lines })

describe("--fail-on middleware-removed", () => {
  it.each<[string, Files, Files, string[]]>([
    [
      "a route",
      inApp(...EXPRESS, 'app.get("/users", requireUser, audit, list)'),
      inApp(...EXPRESS, 'app.get("/users", audit, list)'),
      ["  ts:src/app.ts#app__get__$users__d0 (requireUser)"],
    ],
    [
      "one route of a chain, the others as they were",
      inApp(...EXPRESS, 'app.route("/users/:id").get(requireUser, list).delete(requireUser, drop)'),
      inApp(...EXPRESS, 'app.route("/users/:id").get(requireUser, list).delete(drop)'),
      ["  ts:src/app.ts#app__delete__$users$Zid__d0 (delete:requireUser)"],
    ],
    [
      "the one route a chain is left with",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list).post("/b", requireUser, drop)'),
      inApp(...EXPRESS, 'app.get("/a", list)'),
      ["  ts:src/app.ts#app__get__$a__d0 (get:requireUser)"],
    ],
    [
      "a route whose parameter was renamed with it",
      inApp(
        ...EXPRESS,
        "export function routes(on: express.Express) {",
        '  on.delete("/users/:id", requireUser, drop)',
        "}",
      ),
      inApp(
        ...EXPRESS,
        "export function routes(on: express.Express) {",
        '  on.delete("/users/:userId", drop)',
        "}",
      ),
      ['  ts:src/app.ts#routes ("delete /users/:id" requireUser)'],
    ],
    [
      "an app that registered one for every route",
      inApp(...EXPRESS, "app.use(requireUser)", 'app.get("/users", list)'),
      inApp(...EXPRESS, 'app.get("/users", list)'),
      ["  ts:src/app.ts#app__use__requireUser__d0 (requireUser)"],
    ],
    [
      "a path that registered an imported one",
      inApp(...EXPRESS, 'app.use("/admin", requireUser)', 'app.get("/admin", list)'),
      inApp(...EXPRESS, 'app.get("/admin", list)'),
      ["  ts:src/app.ts#app__use__$admin__d0 (requireUser)"],
    ],
    [
      "an app that wrote one in place",
      inApp(
        ...EXPRESS,
        "app.use((req, _res, next) => { if (!req.user) throw new Error('no'); next() })",
        'app.get("/users", list)',
      ),
      inApp(...EXPRESS, 'app.get("/users", list)'),
      ["  ts:src/app.ts#app__use__d0 (no longer registered)"],
    ],
    [
      "an endpoint another file registers anew",
      { "src/app.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'] },
      {
        "src/app.ts": [...EXPRESS, 'app.get("/other", list)'],
        "src/admin.ts": [...EXPRESS, 'app.delete("/users/:key", (req, res) => { res.json(1) })'],
      },
      ["  ts:src/app.ts#app__delete__$users$Zid__d0 (requireUser)"],
    ],
    [
      "a Hono chain's use, and the route it is left with",
      inApp(
        ...HONO,
        'export const app = new Hono().use("/x/*", audit).get("/x/:id", requireUser, list)',
      ),
      inApp(...HONO, 'export const app = new Hono().get("/x/:id", list)'),
      ['  ts:src/app.ts#app ("use /x/*" audit, "get /x/:id" requireUser)'],
    ],
    [
      "a Fastify hook, and each route it ran ahead of",
      inApp(...FASTIFY, 'app.addHook("onRequest", requireUser)', 'app.get("/users", list)'),
      inApp(...FASTIFY, 'app.get("/users", list)'),
      [
        "  ts:src/app.ts#app__get__$users__d0 (requireUser)",
        "  ts:src/app.ts#app__addHook__onRequest__d0 (no longer registered)",
      ],
    ],
    [
      "a procedure of a router, which marks none that takes none",
      inApp(
        ...TRPC,
        "export const users = t.router({ list: protectedProcedure.query(() => []), drop: protectedProcedure.mutation(() => 1) })",
      ),
      inApp(
        ...TRPC,
        "export const users = t.router({ list: protectedProcedure.query(() => []), drop: t.procedure.mutation(() => 1) })",
      ),
      ["  ts:src/app.ts#users (drop:protectedProcedure)"],
    ],
    [
      "an argument that decides what one lets through",
      inApp(...EXPRESS, 'app.get("/users", allow("admin"), list)'),
      inApp(...EXPRESS, 'app.get("/users", allow("user"), list)'),
      ['  ts:src/app.ts#app__get__$users__d0 (allow("admin"))'],
    ],
    [
      "a chain whose guard is narrowed to one of its routes",
      inApp(...EXPRESS, 'app.use(requireUser).get("/a", list).post("/b", drop)'),
      inApp(...EXPRESS, 'app.get("/a", requireUser, list).post("/b", drop)'),
      ["  ts:src/app.ts#app__post__$a__d0 (requireUser)"],
    ],
    [
      "a route chained with another that holds the guard in its place",
      inApp(...EXPRESS, 'app.post("/a", requireUser, list)'),
      inApp(...EXPRESS, 'app.post("/a", list).get("/b", requireUser, list)'),
      ["  ts:src/app.ts#app__get__$a__d0 (requireUser)"],
    ],
    [
      "an endpoint registered again, another server of it holding the guard",
      {
        "src/b.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'],
        "src/other.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'],
      },
      {
        "src/c.ts": [...EXPRESS, 'app.delete("/users/:id", drop)'],
        "src/other.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'],
      },
      ["  ts:src/b.ts#app__delete__$users$Zid__d0 (requireUser)"],
    ],
    [
      "an endpoint registered again beside one that holds the guard",
      { "src/b.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'] },
      {
        "src/c.ts": [...EXPRESS, 'app.route("/users/:id").get(requireUser, list).delete(drop)'],
      },
      ["  ts:src/b.ts#app__delete__$users$Zid__d0 (requireUser)"],
    ],
    [
      "an endpoint a handler of every method answers now",
      { "src/app.ts": [...EXPRESS, 'app.delete("/users/:id", requireUser, drop)'] },
      { "src/all.ts": [...EXPRESS, 'app.all("/users/:id", drop)'] },
      ["  ts:src/app.ts#app__delete__$users$Zid__d0 (requireUser)"],
    ],
    [
      "an app whose registration went to a test",
      inApp(...EXPRESS, "app.use(requireUser)", 'app.get("/users", list)'),
      {
        "src/app.ts": [...EXPRESS, 'app.get("/users", list)'],
        "src/app.test.ts": [...EXPRESS, "app.use(requireUser)", 'app.get("/users", list)'],
      },
      ["  ts:src/app.test.ts#app__use__requireUser__d0 (requireUser)"],
    ],
    [
      "a route whose guarded form went to a test",
      { "src/app.ts": [...EXPRESS, 'app.get("/users", requireUser, list)'] },
      {
        "src/b.ts": [...EXPRESS, 'app.get("/users", list)'],
        "src/b.test.ts": [...EXPRESS, 'app.get("/users", requireUser, list)'],
      },
      ["  ts:src/b.test.ts#app__get__$users__d0 (requireUser)"],
    ],
    [
      "a Hono app that runs its own under one path now",
      inApp(...HONO, "const app = new Hono()", 'app.use("*", requireUser)', 'app.get("/a", list)'),
      inApp(
        ...HONO,
        "const app = new Hono()",
        'app.use("/admin/*", requireUser)',
        'app.get("/a", list)',
      ),
      ["  ts:src/app.ts#app__use_____d0 (requireUser)"],
    ],
    [
      "an Express app that mounts its own under a longer path",
      inApp(...EXPRESS, 'app.use("/api", requireUser)', 'app.get("/api/users", list)'),
      inApp(...EXPRESS, 'app.use("/api/admin", requireUser)', 'app.get("/api/users", list)'),
      ["  ts:src/app.ts#app__use__$api__d0 (requireUser)"],
    ],
    [
      "an app that wrote one in place, another file adding one that only logs",
      inApp(...EXPRESS, INLINE_GUARD, 'app.get("/users", list)'),
      {
        "src/app.ts": [...EXPRESS, 'app.get("/users", list)'],
        "src/metrics.ts": [...EXPRESS, INLINE_LOGGER],
      },
      ["  ts:src/app.ts#app__use__d0 (no longer registered)"],
    ],
    [
      "an app that wrote two in place and keeps the one that logs",
      inApp(...EXPRESS, INLINE_GUARD, INLINE_LOGGER, 'app.get("/users", list)'),
      inApp(...EXPRESS, INLINE_LOGGER, 'app.get("/users", list)'),
      ["  ts:src/app.ts#app__use__d0 (no longer registered)"],
    ],
    [
      "a hook that runs after the handler now",
      inApp(...FASTIFY, inlineHook("onRequest"), 'app.get("/users", list)'),
      inApp(...FASTIFY, inlineHook("onResponse"), 'app.get("/users", list)'),
      ["  ts:src/app.ts#app__addHook__onResponse__d0 (no longer registered)"],
    ],
    [
      "a function deleted that registered one on the app it was handed",
      {
        "src/auth.ts": APPLY_AUTH,
        "src/app.ts": [
          'import { applyAuth } from "./auth"',
          ...EXPRESS,
          "applyAuth(app)",
          'app.get("/users", list)',
        ],
      },
      { "src/app.ts": [...EXPRESS, 'app.get("/users", list)'] },
      ['  ts:src/auth.ts#applyAuth ("use /" requireUser)'],
    ],
    [
      "a function emptied that registered one on the app it was handed",
      {
        "src/auth.ts": APPLY_AUTH,
        "src/app.ts": [
          'import { applyAuth } from "./auth"',
          ...EXPRESS,
          "applyAuth(app)",
          'app.get("/users", list)',
        ],
      },
      {
        "src/auth.ts": [
          'import type { Express } from "express"',
          "export function applyAuth(app: Express) {}",
        ],
        "src/app.ts": [
          'import { applyAuth } from "./auth"',
          ...EXPRESS,
          "applyAuth(app)",
          'app.get("/users", list)',
        ],
      },
      ['  ts:src/auth.ts#applyAuth ("use /" requireUser)'],
    ],
    [
      "a Fastify plugin deleted that hooked the app, with what registered it",
      {
        "src/auth.ts": HOOKING_PLUGIN,
        "src/app.ts": [
          'import { auth } from "./auth"',
          ...FASTIFY,
          "app.register(auth)",
          'app.get("/users", list)',
        ],
      },
      { "src/app.ts": [...FASTIFY, 'app.get("/users", list)'] },
      [
        '  ts:src/app.ts#app__register__auth__d0 ("register" auth)',
        "  ts:src/auth.ts#auth (no longer registered)",
      ],
    ],
    [
      "a Fastify app that stops loading a package's plugin",
      inApp(...FASTIFY, "app.register(helmet)", 'app.get("/users", list)'),
      inApp(...FASTIFY, 'app.get("/users", list)'),
      ['  ts:src/app.ts#app__register__helmet__d0 ("register" helmet)'],
    ],
    [
      "a Fastify plugin that hands a package's one other options",
      { "src/users.ts": usersPlugin("app.register(rateLimit, { max: 10 })") },
      { "src/users.ts": usersPlugin("app.register(rateLimit, { max: 1000 })") },
      ['  ts:src/users.ts#users ("register" rateLimit, { max: 10 })'],
    ],
    [
      "a Fastify plugin unloaded that itself loads a package's",
      {
        "src/secure.ts": SECURING_PLUGIN,
        "src/app.ts": [
          ...FASTIFY,
          'app.register(import("./secure"), { hsts: true })',
          'app.get("/users", list)',
        ],
      },
      {
        "src/secure.ts": SECURING_PLUGIN,
        "src/app.ts": [...FASTIFY, 'app.get("/users", list)'],
      },
      ['  ts:src/app.ts#app__register__d0 ("register" import("./secure"), { hsts: true })'],
    ],
    [
      "a function that makes a Fastify app and hooks it, its routes in another file",
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": fastifyFactory('  app.addHook("onRequest", requireUser)'),
      },
      { "src/users.ts": usersPlugin(), "src/app.ts": fastifyFactory() },
      ["  ts:src/app.ts#build (no longer registered)"],
    ],
    [
      "what a Fastify plugin answers with where no route does",
      { "src/users.ts": usersPlugin("app.setNotFoundHandler({ preHandler: requireUser }, list)") },
      { "src/users.ts": usersPlugin("app.setNotFoundHandler(list)") },
      ['  ts:src/users.ts#users ("not-found /" requireUser)'],
    ],
    [
      "a chain gone that registered one for the whole app",
      inApp(...EXPRESS, 'app.use(requireUser).get("/health", list)', 'app.get("/a", list)'),
      inApp(...EXPRESS, 'app.get("/a", list)'),
      ["  ts:src/app.ts#app__get__$health__d0 (requireUser)"],
    ],
    ...["/files/*", "/x/:id?"].map((path): [string, Files, Files, string[]] => [
      `a Hono chain left with one route at ${path}`,
      inApp(
        ...HONO,
        `export const app = new Hono().get("${path}", requireUser, list).get("/b", list)`,
      ),
      inApp(...HONO, `export const app = new Hono().get("${path}", list)`),
      [`  ts:src/app.ts#app ("get ${path}" requireUser)`],
    ]),
    [
      "the root of a mounted Hono app left with one route",
      {
        "src/users.ts": [
          ...HONO,
          'export const users = new Hono().get("/", requireUser, list).post("/", drop)',
        ],
        "src/app.ts": [
          ...HONO,
          'import { users } from "./users"',
          "const app = new Hono()",
          'app.route("/api/users", users)',
        ],
      },
      {
        "src/users.ts": [...HONO, 'export const users = new Hono().get("/", list)'],
        "src/app.ts": [
          ...HONO,
          'import { users } from "./users"',
          "const app = new Hono()",
          'app.route("/api/users", users)',
        ],
      },
      ['  ts:src/users.ts#users ("get /" requireUser)'],
    ],
    [
      "one of a router's two mounts",
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [
          ...EXPRESS,
          'import { users } from "./users"',
          'app.use("/v1", users)',
          'app.use("/v2", requireUser, users)',
        ],
      },
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [
          ...EXPRESS,
          'import { users } from "./users"',
          'app.use("/v1", users)',
          'app.use("/v2", users)',
        ],
      },
      ["  ts:src/app.ts#app__use__$v2__d0 (requireUser)"],
    ],
    [
      "one of two apps, the other gaining the guard",
      {
        "src/admin.ts": [...ADMIN_APP, "admin.use(requireUser)", 'admin.get("/stats", list)'],
        "src/app.ts": [...EXPRESS, 'app.get("/users", list)'],
      },
      {
        "src/admin.ts": [...ADMIN_APP, 'admin.get("/stats", list)'],
        "src/app.ts": [...EXPRESS, "app.use(requireUser)", 'app.get("/users", list)'],
      },
      ["  ts:src/admin.ts#admin__use__requireUser__d0 (requireUser)"],
    ],
    [
      "the routes a router's mount took with it to another path",
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [
          ...EXPRESS,
          'import { users } from "./users"',
          'app.use("/v1", requireUser, users)',
        ],
      },
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [...EXPRESS, 'import { users } from "./users"', 'app.use("/v2", users)'],
      },
      ["  ts:src/app.ts#app__use__$v1__d0 (requireUser)"],
    ],
    [
      "a route handler whose wrapper asks for another role",
      inNextRoute('withUser(async () => new Response(), { role: "admin" })'),
      inNextRoute('withUser(async () => new Response(), { role: "user" })'),
      ['  ts:app/api/users/route.ts#GET (withUser(…, { role: "admin" }))'],
    ],
    [
      "a Koa app, whose routes are a router's in another file",
      {
        "src/users.ts": koaUsers('users.get("/:id", list)'),
        "src/app.ts": koaApp("app.use(requireUser)"),
      },
      { "src/users.ts": koaUsers('users.get("/:id", list)'), "src/app.ts": koaApp() },
      ["  ts:src/app.ts#app__use__requireUser__d0 (requireUser)"],
    ],
    [
      "a path of a Koa router that is served under a prefix",
      {
        "src/users.ts": koaUsers(
          'users.use("/admin", requireUser)',
          'users.get("/admin/all", list)',
        ),
      },
      { "src/users.ts": koaUsers('users.get("/admin/all", list)') },
      ['  ts:src/users.ts#users__use__$admin__d0 ("use /admin" requireUser)'],
    ],
    [
      "one of what an Astro site's middleware is a sequence of",
      onAstro("src/middleware.ts", "export const onRequest = sequence(audit, withUser)"),
      onAstro("src/middleware.ts", "export const onRequest = sequence(audit)"),
      ["  ts:src/middleware.ts#onRequest (withUser)"],
    ],
    [
      "one of an Astro site's actions",
      onAstro(
        "src/actions/index.ts",
        "export const server = { save: withUser(defineAction({ handler: async () => 1 })), drop: withUser(defineAction({ handler: async () => 1 })) }",
      ),
      onAstro(
        "src/actions/index.ts",
        "export const server = { save: withUser(defineAction({ handler: async () => 1 })), drop: defineAction({ handler: async () => 1 }) }",
      ),
      ["  ts:src/actions/index.ts#server (drop:withUser(…))"],
    ],
    [
      "one of a page's form actions",
      inPageActions("save: withUser(async () => {}), drop: withUser(async () => {})"),
      inPageActions("save: async () => {}, drop: withUser(async () => {})"),
      ["  ts:src/routes/users/+page.server.ts#actions (save:withUser(…))"],
    ],
  ])("names what was lost by %s", async (_, before, after, lines) => {
    expect(await said("middleware-removed", before, after)).toEqual(lines)
  })

  it.each<[string, Files, Files]>([
    [
      "a form action gone with its wrapper",
      inPageActions("save: withUser(async () => {}), drop: withUser(async () => {})"),
      inPageActions("drop: withUser(async () => {})"),
    ],
    [
      "a guard of a Koa router moved from its path to its one route there",
      {
        "src/users.ts": koaUsers(
          'users.use("/admin", requireUser)',
          'users.get("/admin/all", list)',
        ),
      },
      { "src/users.ts": koaUsers('users.get("/admin/all", requireUser, list)') },
    ],
    [
      "an Astro action moved to a const with its wrapper",
      onAstro(
        "src/actions/index.ts",
        "export const server = { save: withUser(defineAction({ handler: async () => 1 })) }",
      ),
      onAstro(
        "src/actions/index.ts",
        "const save = withUser(defineAction({ handler: async () => 1 }))",
        "export const server = { save }",
      ),
    ],
    [
      "a route gone with its middleware",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)', 'app.get("/b", list)'),
      inApp(...EXPRESS, 'app.get("/b", list)'),
    ],
    [
      "one route of a chain gone with its middleware",
      inApp(...EXPRESS, 'app.route("/users/:id").get(list).delete(requireUser, drop)'),
      inApp(...EXPRESS, 'app.route("/users/:id").get(list)'),
    ],
    [
      "one of two routes a chain registers gone, the other keeping its own",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list).post("/b", audit, drop)'),
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)'),
    ],
    [
      "a second route chained on",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)'),
      inApp(...EXPRESS, 'app.get("/a", requireUser, list).get("/b", audit, list)'),
    ],
    [
      "middleware added and reordered",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)'),
      inApp(...EXPRESS, 'app.get("/a", audit, requireUser, list)'),
    ],
    [
      "a registration moved to another file",
      { "src/app.ts": [...EXPRESS, "app.use(requireUser)"] },
      { "src/app.ts": EXPRESS, "src/server.ts": [...EXPRESS, "app.use(requireUser)"] },
    ],
    [
      "a hook that runs after the handler",
      inApp(...FASTIFY, 'app.addHook("onResponse", requireUser)', 'app.get("/users", list)'),
      inApp(...FASTIFY, 'app.get("/users", list)'),
    ],
    [
      "one of two routes gone and the other, which held none, moved",
      { "src/app.ts": [...EXPRESS, 'app.get("/a", requireUser, list).get("/b", list)'] },
      { "src/b.ts": [...EXPRESS, 'app.get("/b", list)'] },
    ],
    [
      "a guarded route gone that a test still serves bare",
      { "src/app.ts": [...EXPRESS, 'app.get("/a", requireUser, list)', 'app.get("/b", list)'] },
      {
        "src/app.ts": [...EXPRESS, 'app.get("/b", list)'],
        "src/app.test.ts": [...EXPRESS, 'app.get("/a", list)'],
      },
    ],
    [
      "a router gone with its middleware and routes",
      { "src/admin.ts": ADMIN_ROUTER, ...inApp(...EXPRESS, 'app.get("/a", list)') },
      inApp(...EXPRESS, 'app.get("/a", list)'),
    ],
    [
      "one of a router's two mounts gone",
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [
          ...EXPRESS,
          'import { users } from "./users"',
          'app.use("/v1", users)',
          'app.use("/v2", users)',
        ],
      },
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [...EXPRESS, 'import { users } from "./users"', 'app.use("/v2", users)'],
      },
    ],
    [
      "one of two apps gone with its middleware and routes",
      {
        "src/admin.ts": [...ADMIN_APP, "admin.use(requireUser)", 'admin.get("/stats", list)'],
        ...inApp(...EXPRESS, 'app.get("/users", list)'),
      },
      inApp(...EXPRESS, 'app.get("/users", list)'),
    ],
    [
      "a router written in another file under another name",
      {
        "src/admin.ts": ADMIN_ROUTER,
        ...inApp(...EXPRESS, 'import { admin } from "./admin"', 'app.use("/v1", admin)'),
      },
      {
        "src/staff.ts": ADMIN_ROUTER.map((line) => line.replaceAll("admin", "staff")),
        ...inApp(...EXPRESS, 'import { staff } from "./staff"', 'app.use("/v1", staff)'),
      },
    ],
    [
      "a middleware function renamed wherever it is registered",
      {
        "src/user.ts": [GUARD_FUNCTION],
        ...inApp(
          ...EXPRESS_ALONE,
          'import { checkUser } from "./user"',
          "app.use(checkUser)",
          'app.get("/users", checkUser, (req, res) => { res.json(1) })',
        ),
      },
      {
        "src/user.ts": [GUARD_FUNCTION.replace("checkUser", "ensureUser")],
        ...inApp(
          ...EXPRESS_ALONE,
          'import { ensureUser } from "./user"',
          "app.use(ensureUser)",
          'app.get("/users", ensureUser, (req, res) => { res.json(1) })',
        ),
      },
    ],
    [
      "the last route of a function gone",
      inApp(
        ...EXPRESS,
        "export function routes(on: express.Express) {",
        "  on.use(audit)",
        '  on.delete("/users/:id", requireUser, drop)',
        "}",
      ),
      inApp(...EXPRESS, "export function routes(on: express.Express) {", "  on.use(audit)", "}"),
    ],
    [
      "the last route of a Fastify plugin gone",
      inApp(
        ...FASTIFY,
        "export async function users(on: FastifyInstance) {",
        '  on.addHook("onRequest", requireUser)',
        '  on.get("/users", list)',
        "}",
      ),
      inApp(
        ...FASTIFY,
        "export async function users(on: FastifyInstance) {",
        '  on.addHook("onRequest", requireUser)',
        "}",
      ),
    ],
    [
      "a Fastify plugin of routes gone, with what registered it",
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers("app.register(users)", 'app.get("/health", list)'),
      },
      { "src/app.ts": [...FASTIFY, 'app.get("/health", list)'] },
    ],
    [
      "a Fastify plugin of routes loaded under another prefix",
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers('app.register(users, { prefix: "/v1" })'),
      },
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers('app.register(users, { prefix: "/v2" })'),
      },
    ],
    [
      "a Fastify plugin unloaded that hooks nothing",
      {
        "src/db.ts": DECORATING_PLUGIN,
        "src/app.ts": [
          'import { db } from "./db"',
          ...FASTIFY,
          "app.register(db)",
          'app.get("/users", list)',
        ],
      },
      { "src/db.ts": DECORATING_PLUGIN, "src/app.ts": [...FASTIFY, 'app.get("/users", list)'] },
    ],
    [
      "a package's plugin loaded by the app and no longer by one of its plugins",
      {
        "src/users.ts": usersPlugin("app.register(helmet)"),
        "src/app.ts": loadingUsers("app.register(users)"),
      },
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers("app.register(helmet)", "app.register(users)"),
      },
    ],
    [
      "what a Fastify plugin answers with where no route does gone with its guard",
      { "src/users.ts": usersPlugin("app.setNotFoundHandler({ preHandler: requireUser }, list)") },
      { "src/users.ts": usersPlugin() },
    ],
    [
      "a procedure moved into a const beside its router",
      inApp(...TRPC, "export const users = t.router({ list: protectedProcedure.query(() => []) })"),
      inApp(
        ...TRPC,
        "const list = protectedProcedure.query(() => [])",
        "export const users = t.router({ list })",
      ),
    ],
    [
      "one of two procedures moved into a const beside its router",
      inApp(
        ...TRPC,
        "export const users = t.router({ list: protectedProcedure.query(() => []), drop: protectedProcedure.mutation(() => 1) })",
      ),
      inApp(
        ...TRPC,
        "const list = protectedProcedure.query(() => [])",
        "export const users = t.router({ list, drop: protectedProcedure.mutation(() => 1) })",
      ),
    ],
    [
      "a tRPC middleware gone that no procedure used",
      inApp(...TRPC, "export const logged = t.middleware(({ next }) => next())"),
      inApp(...TRPC),
    ],
    [
      "one registration of two split in two",
      inApp(...EXPRESS, "app.use(requireUser, audit)", 'app.get("/a", list)'),
      inApp(...EXPRESS, "app.use(requireUser)", "app.use(audit)", 'app.get("/a", list)'),
    ],
    [
      "two registrations written as one",
      inApp(...EXPRESS, "app.use(requireUser)", "app.use(audit)", 'app.get("/a", list)'),
      inApp(...EXPRESS, "app.use(requireUser, audit)", 'app.get("/a", list)'),
    ],
    [
      "another registered above one on its path",
      inApp(...EXPRESS, 'app.use("/api", requireUser)', 'app.get("/api/a", list)'),
      inApp(
        ...EXPRESS,
        'app.use("/api", audit)',
        'app.use("/api", requireUser)',
        'app.get("/api/a", list)',
      ),
    ],
    [
      "another registered above one for every path of a Hono app",
      inApp(...HONO, "const app = new Hono()", 'app.use("*", requireUser)', 'app.get("/a", list)'),
      inApp(
        ...HONO,
        "const app = new Hono()",
        'app.use("*", audit)',
        'app.use("*", requireUser)',
        'app.get("/a", list)',
      ),
    ],
    [
      "two registrations on one path swapped",
      inApp(
        ...EXPRESS,
        'app.use("/a", audit)',
        'app.use("/a", requireUser)',
        'app.get("/a", list)',
      ),
      inApp(
        ...EXPRESS,
        'app.use("/a", requireUser)',
        'app.use("/a", audit)',
        'app.get("/a", list)',
      ),
    ],
    [
      "one registered above another written in place",
      inApp(...EXPRESS, INLINE_GUARD, 'app.get("/a", list)'),
      inApp(...EXPRESS, INLINE_LOGGER, INLINE_GUARD, 'app.get("/a", list)'),
    ],
    [
      "one written in place whose body was edited",
      inApp(...EXPRESS, INLINE_GUARD, 'app.get("/a", list)'),
      inApp(
        ...EXPRESS,
        "app.use((req, _res, next) => { if (!req.user) throw new HttpError(401); next() })",
        'app.get("/a", list)',
      ),
    ],
    [
      "the guard of each route written once for the app",
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)', 'app.delete("/b", requireUser, drop)'),
      inApp(...EXPRESS, "app.use(requireUser)", 'app.get("/a", list)', 'app.delete("/b", drop)'),
    ],
    [
      "the guard of the app written for each route",
      inApp(...EXPRESS, "app.use(requireUser)", 'app.get("/a", list)', 'app.delete("/b", drop)'),
      inApp(...EXPRESS, 'app.get("/a", requireUser, list)', 'app.delete("/b", requireUser, drop)'),
    ],
    [
      "the guard of an app moved to the one router it mounts",
      {
        "src/users.ts": USERS_ROUTER,
        "src/app.ts": [
          ...EXPRESS,
          'import { users } from "./users"',
          "app.use(requireUser)",
          'app.use("/v1", users)',
        ],
      },
      {
        "src/users.ts": [
          ...USERS_ROUTER.slice(0, 3),
          "users.use(requireUser)",
          ...USERS_ROUTER.slice(3),
        ],
        "src/app.ts": [...EXPRESS, 'import { users } from "./users"', 'app.use("/v1", users)'],
      },
    ],
  ])("passes %s", async (_, before, after) => {
    expect(await said("middleware-removed", before, after)).toBeNull()
  })

  it("counts a guard whose code went to a test outside the tests, as its app lost it", async () => {
    const before = inApp(...EXPRESS, "app.use(requireUser)", 'app.get("/users", list)')
    const after = {
      "src/app.ts": [...EXPRESS, 'app.get("/users", list)'],
      "src/app.test.ts": [...EXPRESS, "app.use(requireUser)"],
    }
    const scope = { nonTest: true, exported: false }
    expect(await said("middleware-removed", before, after, scope)).toHaveLength(1)
    expect(await said("middleware-removed", after, inApp(...EXPRESS), scope)).toBeNull()
  })
})

const mountedUnder = (prefix: string): Files => ({
  "src/users.ts": [
    'import { Router } from "express"',
    'import { drop, list } from "./handlers"',
    "export const users = Router()",
    'users.get("/", list)',
    'users.delete("/:id", drop)',
  ],
  "src/app.ts": [...EXPRESS, 'import { users } from "./users"', `app.use("${prefix}", users)`],
})

describe("--fail-on route-removed and route-changed", () => {
  it.each<[string, string, Files, Files, string[] | null]>([
    [
      "names a route no file registers any more",
      "route-removed",
      inApp(...EXPRESS, 'app.get("/a", list)', 'app.get("/b", list)'),
      inApp(...EXPRESS, 'app.get("/a", list)'),
      ["  HTTP GET /b (ts:src/app.ts#app__get__$b__d0)"],
    ],
    [
      "passes a route another file registers now",
      "route-removed",
      { "src/app.ts": [...EXPRESS, 'app.get("/a", list)', 'app.get("/b", list)'] },
      {
        "src/app.ts": [...EXPRESS, 'app.get("/a", list)'],
        "src/b.ts": [...EXPRESS, 'app.get("/b", drop)'],
      },
      null,
    ],
    [
      "names every route under a mount whose path changed, their handlers untouched",
      "route-removed",
      mountedUnder("/v1/users"),
      mountedUnder("/v2/users"),
      [
        "  HTTP DELETE /v1/users/{id} (ts:src/users.ts#users__delete__$Zid__d0)",
        "  HTTP GET /v1/users (ts:src/users.ts#users__get__$__d0)",
      ],
    ],
    [
      "names the handlers under a mount whose path changed, with where each went",
      "route-changed",
      mountedUnder("/v1/users"),
      mountedUnder("/v2/users"),
      [
        "  ts:src/users.ts#users__delete__$Zid__d0 (HTTP DELETE /v1/users/{id} → HTTP DELETE /v2/users/{id})",
        "  ts:src/users.ts#users__get__$__d0 (HTTP GET /v1/users → HTTP GET /v2/users)",
      ],
    ],
    [
      "names what a Fastify plugin served under the prefix another file loads it at",
      "route-removed",
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers('app.register(users, { prefix: "/v1" })'),
      },
      {
        "src/users.ts": usersPlugin(),
        "src/app.ts": loadingUsers('app.register(users, { prefix: "/v2" })'),
      },
      ["  HTTP GET /v1/users (ts:src/users.ts#users)"],
    ],
    [
      "passes a route added and one removed",
      "route-changed",
      inApp(...EXPRESS, 'app.get("/a", list)', 'app.get("/b", list)'),
      inApp(...EXPRESS, 'app.get("/a", list)', 'app.post("/c", drop)'),
      null,
    ],
  ])("%s, under %s", async (_, failOn, before, after, lines) => {
    expect(await said(failOn, before, after)).toEqual(lines)
  })
})

const ORDERS = [
  'import { PrismaClient } from "@prisma/client"',
  "const prisma = new PrismaClient()",
  "export function save(id: string) { return prisma.order.create({ data: { id } }) }",
]

const DRIZZLE = [
  'import { drizzle } from "drizzle-orm/node-postgres"',
  'import { orders } from "./schema"',
  "const db = drizzle(process.env.DATABASE_URL)",
]

describe("--fail-on effect-added and effect-removed", () => {
  it.each<[string, string, Files, Files, string[] | null]>([
    [
      "names a write made in place, and each Symbol that comes to it through a call",
      "effect-added:db.write",
      { "src/a.ts": [...ORDERS, "export function total() { return 1 }"] },
      {
        "src/a.ts": [
          ...ORDERS,
          "export function total() { return save('a') }",
          "export function wipe() { return prisma.order.deleteMany() }",
        ],
      },
      [
        "  ts:src/a.ts#wipe (db.write prisma.order.deleteMany)",
        "  ts:src/a.ts#total (db.write prisma.order.create)",
      ],
    ],
    [
      "passes a read under a clause on writes",
      "effect-added:db.write",
      { "src/a.ts": ORDERS },
      { "src/a.ts": [...ORDERS, "export const all = () => prisma.order.findMany()"] },
      null,
    ],
    [
      "names an effect of any kind without an id",
      "effect-added",
      { "src/a.ts": ORDERS },
      { "src/a.ts": [...ORDERS, "export const all = () => prisma.order.findMany()"] },
      ["  ts:src/a.ts#all (db.read prisma.order.findMany)"],
    ],
    [
      "passes a write moved into a helper its function calls",
      "effect-removed",
      {
        "src/a.ts": [
          ...ORDERS,
          "export function close(id: string) { return prisma.order.delete({ where: { id } }) }",
        ],
      },
      {
        "src/a.ts": [
          ...ORDERS,
          "export function close(id: string) { return drop(id) }",
          "function drop(id: string) { return prisma.order.delete({ where: { id } }) }",
        ],
      },
      null,
    ],
    ...["effect-added:db.write", "effect-removed:db.write"].flatMap(
      (clause): [string, string, Files, Files, null][] => [
        [
          "passes a write whose client was renamed",
          clause,
          { "src/a.ts": ORDERS },
          {
            "src/a.ts": ORDERS.map((line) =>
              line.replaceAll("prisma.", "db.").replace("const prisma", "const db"),
            ),
          },
          null,
        ],
        [
          "passes a write made in a transaction now",
          clause,
          { "src/a.ts": ORDERS },
          {
            "src/a.ts": [
              ...ORDERS.slice(0, 2),
              "export function save(id: string) {",
              "  return prisma.$transaction((tx) => tx.order.create({ data: { id } }))",
              "}",
            ],
          },
          null,
        ],
        [
          "passes a write whose client names no model, made in a transaction now",
          clause,
          {
            "src/a.ts": [...DRIZZLE, "export const save = (row) => db.insert(orders).values(row)"],
          },
          {
            "src/a.ts": [
              ...DRIZZLE,
              "export const save = (row) => db.transaction((tx) => tx.insert(orders).values(row))",
            ],
          },
          null,
        ],
      ],
    ),
    [
      "names a write to another model on the same client",
      "effect-added:db.write",
      { "src/a.ts": ORDERS },
      { "src/a.ts": ORDERS.map((line) => line.replace("order.create", "user.create")) },
      ["  ts:src/a.ts#save (db.write prisma.user.create)"],
    ],
    [
      "names the write a function stopped making",
      "effect-removed:db.write",
      { "src/a.ts": [...ORDERS, "export function close() { return save('a') }"] },
      { "src/a.ts": [...ORDERS, "export function close() { return 'a' }"] },
      ["  ts:src/a.ts#close (db.write prisma.order.create)"],
    ],
  ])("%s, under %s", async (_, failOn, before, after, lines) => {
    expect(await said(failOn, before, after)).toEqual(lines)
  })
})
