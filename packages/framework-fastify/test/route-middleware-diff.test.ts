import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { changeLines, onlyChange, soleChange, useScratchWorkspace } from "@aburi/test-support"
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
        added: ["get /", "delete /:id authenticate"],
        removed: ["get / authenticate", "delete /:id"],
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
      added: ["delete /:id"],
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
