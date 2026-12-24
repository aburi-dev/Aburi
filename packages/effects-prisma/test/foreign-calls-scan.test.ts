import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { prismaEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("prisma-foreign-calls")

const MANIFEST = JSON.stringify({
  dependencies: {
    "@company/db": "*",
    "@prisma/client": "*",
    fastify: "*",
    "nestjs-prisma": "*",
    openai: "*",
    stripe: "*",
  },
})

const effectsOf = async (name: string) => {
  await workspace.writeSource("package.json", MANIFEST)
  const result = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [prismaEffectsPlugin],
  })
  return symbolNamed(result, name).effects.map((e) => [e.id, e.target, e.confidence])
}

describe("scan — calls on other objects beside a Prisma client", () => {
  it("records the client's write and leaves a Map's and a Set's", async () => {
    await workspace.writeSources({
      "src/sessions.ts": [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export class SessionService {",
        "  private readonly sessions = new Map<string, string>()",
        "",
        "  constructor(private readonly prisma: PrismaClient, private readonly tokens: Set<string>) {}",
        "",
        "  async logout(id: string) {",
        "    this.sessions.delete(id)",
        "    this.tokens.delete(id)",
        "    await this.prisma.session.delete({ where: { id } })",
        "  }",
        "}",
      ],
    })
    expect(await effectsOf("SessionService.logout")).toEqual([
      ["db.write", "this.prisma.session.delete", "high"],
    ])
  })

  it("leaves the calls of an SDK whose resources read like models", async () => {
    await workspace.writeSources({
      "src/billing.ts": [
        'import type { User } from "@prisma/client"',
        'import OpenAI from "openai"',
        'import Stripe from "stripe"',
        "",
        "const openai = new OpenAI()",
        "",
        "export class Billing {",
        "  constructor(private readonly stripe: Stripe, private readonly store: Store) {}",
        "",
        "  async open(user: User) {",
        "    await openai.chat.completions.create({ messages: [] })",
        "    await this.stripe.customers.create({ email: user.email })",
        "    await this.store.invoice.create({ data: { userId: user.id } })",
        "  }",
        "}",
      ],
    })
    expect(await effectsOf("Billing.open")).toEqual([
      ["db.write", "this.store.invoice.create", "medium"],
    ])
  })

  it("records a client another package's object holds, and one that package names for Prisma", async () => {
    await workspace.writeSources({
      "src/plugin.ts": [
        'import type { User } from "@prisma/client"',
        'import type { FastifyInstance } from "fastify"',
        'import { PrismaService } from "nestjs-prisma"',
        "",
        "export async function list(fastify: FastifyInstance, orm: PrismaService): Promise<User[]> {",
        "  await orm.$transaction([])",
        "  return fastify.prisma.user.findMany()",
        "}",
      ],
    })
    expect(await effectsOf("list")).toEqual([
      ["db.transaction", "orm.$transaction", "high"],
      ["db.read", "fastify.prisma.user.findMany", "high"],
    ])
  })

  it("records a client's name at medium where another package exports the client's type", async () => {
    await workspace.writeSources({
      "src/orders.ts": [
        'import type { User } from "@prisma/client"',
        'import type { Database } from "@company/db"',
        "",
        "export async function archive(prisma: Database, store: Database, users: User[]) {",
        "  await prisma.$transaction(users.map(archived))",
        "  await store.$transaction(users.map(archived))",
        "}",
      ],
    })
    expect(await effectsOf("archive")).toEqual([
      ["db.transaction", "prisma.$transaction", "medium"],
    ])
  })

  it("reads a type the file declares as the file's, though a platform class has its name", async () => {
    await workspace.writeSources({
      "src/storage.ts": [
        'import type { PrismaClient } from "@prisma/client"',
        "",
        "type Storage = PrismaClient",
        "",
        "export async function forget(storage: Storage, id: string) {",
        "  await storage.user.delete({ where: { id } })",
        "  await storage.$transaction([])",
        "}",
      ],
    })
    expect(await effectsOf("forget")).toEqual([
      ["db.write", "storage.user.delete", "medium"],
      ["db.transaction", "storage.$transaction", "medium"],
    ])
  })
})
