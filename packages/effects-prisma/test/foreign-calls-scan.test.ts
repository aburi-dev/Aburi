import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { prismaEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("prisma-foreign-calls")

const effectsOf = async (name: string) => {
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
})
