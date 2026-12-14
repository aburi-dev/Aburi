import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { fastifyFrameworkPlugin } from "@aburi/framework-fastify"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("fastify-route-effects")

const lineup = {
  languages: [langTypescriptPlugin],
  frameworks: [fastifyFrameworkPlugin],
  effects: [prismaEffectsPlugin],
}

describe("scan — a Fastify server whose hook and handlers reach a database", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/db.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "export const prisma = new PrismaClient()",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/guards.ts",
      [
        'import type { FastifyRequest } from "fastify"',
        'import { prisma } from "./db"',
        "",
        "export async function authenticate(request: FastifyRequest) {",
        "  await prisma.session.findFirst({ where: { token: request.headers.authorization } })",
        "}",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/orders.ts",
      [
        'import type { FastifyPluginAsync } from "fastify"',
        'import { prisma } from "./db"',
        "",
        "async function listOrders() {",
        "  return prisma.order.findMany()",
        "}",
        "",
        "export const orders: FastifyPluginAsync = async (fastify) => {",
        '  fastify.get("/", listOrders)',
        '  fastify.delete("/:id", async (request) => prisma.order.delete({ where: { id: request.params.id } }))',
        "}",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/server.ts",
      [
        'import Fastify from "fastify"',
        'import { prisma } from "./db"',
        'import { authenticate } from "./guards"',
        'import { orders } from "./orders"',
        "",
        "const app = Fastify()",
        'app.addHook("onRequest", authenticate)',
        'app.post("/users", async (request) => prisma.user.create({ data: request.body }))',
        'app.register(orders, { prefix: "/orders" })',
        "",
      ].join("\n"),
    )
  })

  it("carries what the instance's hook reads to each route it serves", async () => {
    const route = symbolById(
      await scanWith(workspace.root, lineup),
      "ts:src/server.ts#app__post__$users__d0",
    )

    expect(route).toMatchObject({
      extKind: "framework:fastify:route",
      middleware: ["authenticate"],
    })
    expect(
      route.effects.map((e) => [e.id, e.target, e.propagated === true && e.derivedFrom]),
    ).toEqual([
      ["db.write", "prisma.user.create", false],
      ["db.read", "prisma.session.findFirst", ["ts:src/guards.ts#authenticate"]],
    ])
  })

  it("puts what a plugin's routes do on the plugin, a handler it names included", async () => {
    const plugin = symbolById(await scanWith(workspace.root, lineup), "ts:src/orders.ts#orders")

    expect(plugin).toMatchObject({
      extKind: "framework:fastify:plugin",
      middleware: ['"get /"', '"delete /:id"'],
    })
    expect(
      plugin.effects.map((e) => [e.id, e.target, e.propagated === true && e.derivedFrom]),
    ).toEqual([
      ["db.write", "prisma.order.delete", false],
      ["db.read", "prisma.order.findMany", ["ts:src/orders.ts#listOrders"]],
    ])
  })
})
