import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import {
  changeLines,
  httpRoute,
  onlyChange,
  soleChange,
  symbolNamed,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fastifyFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("fastify-middleware")

const lineup = { languages: [langTypescriptPlugin], frameworks: [fastifyFrameworkPlugin] }

const server = (...lines: string[]) =>
  [
    'import Fastify from "fastify"',
    'import { authenticate, listUsers, listOrders } from "./handlers"',
    "const app = Fastify()",
    'app.get("/users", listUsers)',
    'app.get("/orders", listOrders)',
    ...lines,
    "",
  ].join("\n")

const plugin = (...lines: string[]) =>
  [
    'import type { FastifyPluginAsync } from "fastify"',
    'import { authenticate, list, remove } from "./handlers"',
    "export const users: FastifyPluginAsync = async (fastify) => {",
    ...lines.map((line) => `  ${line}`),
    "}",
    "",
  ].join("\n")

describe("diff — a hook added to an instance", () => {
  it("is a middleware added to every route the instance serves", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/server.ts",
      server(),
      server('app.addHook("onRequest", authenticate)'),
    )

    expect(changeLines(diff.symbols)).toEqual([
      "added ts:src/server.ts#app__addHook__onRequest__d0",
      "changed ts:src/server.ts#app__get__$orders__d0 -> ts:src/server.ts#app__get__$orders__d0",
      "changed ts:src/server.ts#app__get__$users__d0 -> ts:src/server.ts#app__get__$users__d0",
    ])
    const route = soleChange(
      diff.symbols.filter((change) => "before" in change && change.after.id.endsWith("users__d0")),
      "changed",
    )
    expect(route.delta).toMatchObject({
      logicChanged: true,
      middleware: { added: ["authenticate"], removed: [], reordered: false },
    })
  })
})

describe("diff — a plugin's routes", () => {
  it("is a logic change of the plugin when a guard moves from one route to another", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/users.ts",
      plugin(
        'fastify.get("/", { preHandler: authenticate }, list)',
        'fastify.delete("/:id", remove)',
      ),
      plugin(
        'fastify.get("/", list)',
        'fastify.delete("/:id", { preHandler: authenticate }, remove)',
      ),
    )

    expect(onlyChange(diff).delta).toMatchObject({
      logicChanged: true,
      middleware: {
        added: ['"get /"', '"delete /:id" authenticate'],
        removed: ['"get /" authenticate', '"delete /:id"'],
        reordered: false,
      },
    })
  })

  it("names a route added to it", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/users.ts",
      plugin('fastify.get("/", list)'),
      plugin('fastify.get("/", list)', 'fastify.delete("/:id", remove)'),
    )

    expect(onlyChange(diff).delta.middleware).toEqual({
      added: ['"delete /:id"'],
      removed: [],
      reordered: false,
    })
  })

  it("leaves the middleware as it was when two routes trade places", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/users.ts",
      plugin('fastify.get("/", list)', 'fastify.delete("/:id", remove)'),
      plugin('fastify.delete("/:id", remove)', 'fastify.get("/", list)'),
    )

    expect(onlyChange(diff).delta.middleware).toEqual({ added: [], removed: [], reordered: false })
  })
})

describe("diff — what a route's reading turns on", () => {
  it("files a path renamed with its handler as a logic change, not a rename", async () => {
    const routes = (name: string) =>
      [
        'import type { FastifyPluginAsync } from "fastify"',
        `export async function ${name}() { return [] }`,
        "export const plugin: FastifyPluginAsync = async (fastify) => {",
        `  fastify.get("/${name}", ${name})`,
        "}",
        "",
      ].join("\n")
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/routes.ts",
      routes("users"),
      routes("members"),
    )

    const change = soleChange(
      diff.symbols.filter((each) => "before" in each && each.after.name === "plugin"),
      "changed",
    )
    expect(change.delta).toMatchObject({
      logicChanged: true,
      logicRenames: [],
      middleware: { added: ['"get /members"'], removed: ['"get /users"'], reordered: false },
    })
  })

  it("is a logic change where an inline guard beside an inline handler is removed", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/server.ts",
      server(
        'app.get("/a", { preHandler: async (req) => { if (!req.user) throw new Error() } }, async () => list())',
      ),
      server('app.get("/a", {}, async () => list())'),
    )

    const route = soleChange(
      diff.symbols.filter((each) => "before" in each && each.after.name === "app__get__$a__d0"),
      "changed",
    )
    expect(route.delta.logicChanged).toBe(true)
  })

  it("moves the hooks a plugin adds off its parent's routes where fastify-plugin is dropped", async () => {
    const auth = (registration: string) =>
      server(
        'import fp from "fastify-plugin"',
        'async function guard(f) { f.addHook("onRequest", authenticate) }',
        registration,
      )
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/server.ts",
      auth("app.register(fp(guard))"),
      auth("app.register(guard)"),
    )

    const route = soleChange(
      diff.symbols.filter((each) => "before" in each && each.after.name === "app__get__$users__d0"),
      "changed",
    )
    expect(route.delta.middleware).toEqual({
      added: [],
      removed: ["authenticate"],
      reordered: false,
    })
  })
})

describe("diff — a second factory that registers what one does", () => {
  it("changes nothing of the plugin both register", async () => {
    const factory = (name: string) => [
      `export function ${name}() {`,
      "  const app = Fastify()",
      '  app.addHook("onRequest", authenticate)',
      "  users(app)",
      "  return app",
      "}",
    ]
    const module = (...factories: string[]) =>
      [
        'import Fastify, { type FastifyInstance } from "fastify"',
        'import { authenticate, list, orders } from "./parts"',
        "function users(app: FastifyInstance) {",
        '  app.get("/a", list)',
        '  app.register(orders, { prefix: "/orders" })',
        "}",
        ...factories,
        "",
      ].join("\n")

    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/app.ts",
      module(...factory("build")),
      module(...factory("build"), ...factory("buildTest")),
    )

    expect(changeLines(diff.symbols)).toEqual(["added ts:src/app.ts#buildTest"])
  })
})

describe("diff — the prefix a plugin is registered under", () => {
  const registering = (options: string) => server(`app.register(users, ${options})`)

  it("is a logic change of the registration, which moves every route of the plugin", async () => {
    await workspace.writeSource("src/users.ts", plugin('fastify.get("/:id", list)'))
    const importing = (source: string) => `import { users } from "./users"\n${source}`
    const { base, head, diff } = await diffOfEditWith(
      workspace,
      lineup,
      "src/server.ts",
      importing(registering('{ prefix: "/v1/users" }')),
      importing(registering('{ prefix: "/v2/people" }')),
    )

    const change = onlyChange(diff)
    expect(change.after.name).toBe("app__register__users__d0")
    expect(change.delta).toMatchObject({
      logicChanged: true,
      middleware: {
        added: ['"register /v2/people" users'],
        removed: ['"register /v1/users" users'],
        reordered: false,
      },
    })
    expect(symbolNamed(base, "users").routes).toEqual([httpRoute("GET", "/v1/users/{id}")])
    expect(symbolNamed(head, "users").routes).toEqual([httpRoute("GET", "/v2/people/{id}")])
  })
})
