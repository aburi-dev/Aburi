import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { expressFrameworkPlugin } from "@aburi/framework-express"
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
import { honoFrameworkPlugin } from "@aburi/framework-hono"
import { trpcFrameworkPlugin } from "@aburi/framework-trpc"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffIRs, scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { evaluateFailOn, formatTriggered, parseFailOn } from "../../src"

const workspace = useScratchWorkspace("request-gates")

const LINEUP = {
  languages: [langTypescriptPlugin],
  // Express last: it reads any `app.get(path, handler)`, and a file here has no package.json to say
  // whose it is.
  frameworks: [
    fastifyFrameworkPlugin,
    honoFrameworkPlugin,
    trpcFrameworkPlugin,
    expressFrameworkPlugin,
  ],
  effects: [prismaEffectsPlugin],
}

const HANDLERS = [
  "export const list = (_req, res) => { res.json([]) }",
  "export const drop = (req, res) => { res.json(req.params.id) }",
  "export const requireUser = (req, res, next) => { if (!req.user) throw new Error('no'); next() }",
  "export const audit = (req, _res, next) => { console.log(req.url); next() }",
]

type Files = Record<string, readonly string[]>

/** What the tripped gate says of an edit from `before` to `after`, or null where none trips. */
async function said(failOn: string, before: Files, after: Files): Promise<string[] | null> {
  const written = { "src/handlers.ts": HANDLERS }
  const scanOf = async (files: Files) => {
    for (const [file, lines] of Object.entries({ ...written, ...files })) {
      await workspace.writeSource(file, `${lines.join("\n")}\n`)
    }
    return (await scanWith(workspace.root, LINEUP)).ir
  }
  const emptied = Object.fromEntries(Object.keys(before).map((file) => [file, []]))
  const base = await scanOf(before)
  const head = await scanOf({ ...emptied, ...after })
  const { firstTriggered } = evaluateFailOn(parseFailOn(failOn), diffIRs(base, head), undefined, {
    base,
    head,
  })
  return firstTriggered === null ? null : formatTriggered(firstTriggered).split("\n").slice(1)
}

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
  ])("names what was lost by %s", async (_, before, after, lines) => {
    expect(await said("middleware-removed", before, after)).toEqual(lines)
  })

  it.each<[string, Files, Files]>([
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
  ])("passes %s", async (_, before, after) => {
    expect(await said("middleware-removed", before, after)).toBeNull()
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
