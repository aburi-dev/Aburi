import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { nitroFrameworkPlugin } from "@aburi/framework-nitro"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("nitro-route")

const lineup = {
  languages: [langTypescriptPlugin],
  frameworks: [nitroFrameworkPlugin],
  effects: [prismaEffectsPlugin],
}

const FILES: Record<string, string> = {
  "package.json": JSON.stringify({
    name: "billing",
    private: true,
    dependencies: { "@prisma/client": "^6.0.0", nuxt: "^4.7.0", vue: "^3.5.0" },
  }),
  "server/utils/db.ts": [
    'import { PrismaClient } from "@prisma/client"',
    "",
    "export const prisma = new PrismaClient()",
    "",
  ].join("\n"),
  "server/utils/auth.ts": [
    'import { prisma } from "./db"',
    "",
    "export const requireUser = defineEventHandler(async (event) => {",
    '  const token = getCookie(event, "session") ?? ""',
    "  event.context.user = await prisma.session.findUnique({ where: { token } })",
    "  if (!event.context.user) throw createError({ statusCode: 401 })",
    "})",
    "",
  ].join("\n"),
  "server/middleware/request-id.ts": [
    'import { prisma } from "../utils/db"',
    "",
    "export default defineEventHandler(async (event) => {",
    "  await prisma.requestLog.create({ data: { path: event.path } })",
    "})",
    "",
  ].join("\n"),
  "server/api/invoices/index.post.ts": [
    'import { requireUser } from "../../utils/auth"',
    'import { prisma } from "../../utils/db"',
    "",
    "export default defineEventHandler({",
    "  onRequest: [requireUser],",
    "  handler: async (event) => prisma.invoice.create({ data: await readBody(event) }),",
    "})",
    "",
  ].join("\n"),
  "server/api/invoices/[id].delete.ts": [
    'import { prisma } from "../../utils/db"',
    "",
    "export default defineEventHandler(async (event) => {",
    "  if (!event.context.user?.isAdmin) throw createError({ statusCode: 403 })",
    '  await prisma.invoice.delete({ where: { id: getRouterParam(event, "id") } })',
    "})",
    "",
  ].join("\n"),
}

const effectsOf = (symbol: IRSymbol) =>
  symbol.effects.map(({ id, propagated }) => `${id}${propagated === true ? " (propagated)" : ""}`)

describe("scan — a Nuxt app whose server routes reach a database", () => {
  beforeEach(async () => {
    for (const [path, content] of Object.entries(FILES)) await workspace.writeSource(path, content)
  })

  it("puts a route's own write on it, and the read its onRequest guard makes", async () => {
    const result = await scanWith(workspace.root, lineup)
    const create = symbolById(result, "ts:server/api/invoices/index.post.ts#<default>")

    expect(create.extKind).toBe("framework:nitro:route")
    expect(create.derivedBy).toEqual(
      expect.arrayContaining(["framework:nitro:route:POST", "route-path:/api/invoices"]),
    )
    expect(create.middleware).toEqual(["requireUser"])
    expect(effectsOf(create)).toEqual(["db.write", "db.read (propagated)"])
  })

  it("keeps a route's check as a guard in front of its write", async () => {
    const result = await scanWith(workspace.root, lineup)
    const remove = symbolById(result, "ts:server/api/invoices/[id].delete.ts#<default>")

    expect(remove.derivedBy).toEqual(
      expect.arrayContaining(["framework:nitro:route:DELETE", "route-path:/api/invoices/:id"]),
    )
    expect(remove.rules.map(({ type }) => type)).toEqual(["guard", "throw"])
    expect(effectsOf(remove)).toEqual(["db.write"])
  })

  it("files server middleware with the write it makes on every request", async () => {
    const result = await scanWith(workspace.root, lineup)
    const middleware = symbolById(result, "ts:server/middleware/request-id.ts#<default>")

    expect(middleware.extKind).toBe("framework:nitro:middleware")
    expect(effectsOf(middleware)).toEqual(["db.write"])
    expect(symbolById(result, "ts:server/utils/auth.ts#requireUser").extKind).toBeNull()
  })
})
