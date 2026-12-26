import { DEFAULT_CLASSIFY_TIMEOUT_MS } from "@aburi/core"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { irSchemaViolations, spend, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { EffectPlugin } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { prismaEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("prisma-call-effects")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [prismaEffectsPlugin] })

describe("scan — Prisma calls in a service file", () => {
  it("records each delegate verb and $transaction on the function that makes the call", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export async function listUsers(prisma: PrismaClient) {",
        '  report("listing")',
        "  return prisma.user.findMany()",
        "}",
        "",
        "export async function createInvoice(prisma: PrismaClient, data: unknown) {",
        "  return prisma.invoice.create({ data })",
        "}",
        "",
        "export async function moveUser(prisma: PrismaClient) {",
        "  return prisma.$transaction(async (tx) => {",
        "    return tx.user.create({ data: {} })",
        "  })",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(result.ir.stats.effectClassifyTimeouts).toBeUndefined()
    const listUsers = symbolNamed(result, "listUsers")
    expect(listUsers.effects).toMatchObject([
      {
        id: "db.read",
        target: "prisma.user.findMany",
        confidence: "high",
        derivedBy: "effects-plugin:prisma:read",
      },
    ])
    expect(listUsers.calls.map((c) => c.target)).toEqual(["report"])
    const createInvoice = symbolNamed(result, "createInvoice")
    expect(createInvoice.effects).toMatchObject([
      { id: "db.write", target: "prisma.invoice.create", derivedBy: "effects-plugin:prisma:write" },
    ])
    expect(createInvoice.calls).toEqual([])
    expect(symbolNamed(result, "moveUser").effects).toMatchObject([
      {
        id: "db.transaction",
        target: "prisma.$transaction",
        derivedBy: "effects-plugin:prisma:tx",
      },
      { id: "db.write", target: "tx.user.create", confidence: "high" },
    ])
  })

  it("classifies a call behind a type assertion as its unasserted spelling", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export function notify(emitter: any, x: any) {",
        "  (emitter as Foo.Bar)!.update(x)",
        "  return (emitter as Foo.Bar).update(x)",
        "}",
        "",
        "export function createUser(prisma: any, data: unknown) {",
        "  return (prisma as PrismaClient).user.create({ data })",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    const notify = symbolNamed(result, "notify")
    expect(notify.effects).toEqual([])
    expect(notify.calls.map((c) => c.target)).toEqual(["emitter!.update", "emitter.update"])
    expect(symbolNamed(result, "createUser").effects).toMatchObject([
      { id: "db.write", target: "prisma.user.create", confidence: "high" },
    ])
  })

  it("keeps a write whose argument list carries a comment", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export async function removeUser(prisma: PrismaClient, id: string) {",
        "  return prisma.user.delete(",
        "    // hard delete: the row has no soft-delete column",
        "    { where: { id } },",
        "  )",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(symbolNamed(result, "removeUser").effects).toMatchObject([
      { id: "db.write", target: "prisma.user.delete", confidence: "high" },
    ])
  })

  it("reads what a raw query it can see the text of does, and declines any other", async () => {
    await workspace.writeSource(
      "src/reports.ts",
      [
        'import { Prisma, PrismaClient } from "@prisma/client"',
        "",
        "export async function totals(prisma: PrismaClient, id: string) {",
        `  return prisma.$queryRaw\`SELECT sum(amount) FROM invoice WHERE user_id = \${id}\``,
        "}",
        "",
        "export async function purge(prisma: PrismaClient) {",
        '  return prisma.$executeRawUnsafe("DELETE FROM session")',
        "}",
        "",
        "export async function typed(prisma: PrismaClient) {",
        '  return prisma.$queryRaw<User[]>`SELECT * FROM "User"`',
        "}",
        "",
        "export async function built(prisma: PrismaClient) {",
        "  await prisma.$executeRaw(Prisma.sql`UPDATE session SET open = false WHERE stale`)",
        '  return prisma.$queryRaw(Prisma.raw("SELECT 1"))',
        "}",
        "",
        "export async function adHoc(prisma: PrismaClient, text: string) {",
        "  await prisma.$executeRawUnsafe(text)",
        "  await prisma.$queryRaw(statementOf`SELECT 1`)",
        '  await prisma.$executeRawUnsafe("DO $$ BEGIN PERFORM purge(); END $$")',
        "  return prisma.$queryRawTyped(topUsers())",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(
      result.ir.symbols.flatMap(({ name, effects }) =>
        effects.map(({ id, target, clauses }) => [name, id, target, clauses]),
      ),
    ).toEqual([
      ["built", "db.write", "prisma.$executeRaw", ["update", "where"]],
      ["built", "db.read", "prisma.$queryRaw", ["select"]],
      ["purge", "db.write", "prisma.$executeRawUnsafe", ["delete"]],
      ["totals", "db.read", "prisma.$queryRaw", ["select", "where"]],
      ["typed", "db.read", "prisma.$queryRaw", ["select"]],
    ])
    expect(result.ir.stats.declinedCalls).toEqual(
      [
        ["prisma.$executeRawUnsafe", 21],
        ["prisma.$queryRaw", 22],
        ["prisma.$executeRawUnsafe", 23],
        ["prisma.$queryRawTyped", 24],
      ].map(([target, line]) => ({
        plugin: "effects-prisma",
        symbolId: "ts:src/reports.ts#adHoc",
        target,
        line,
        reason: "effects-plugin:prisma:raw-query",
      })),
    )
    expect(irSchemaViolations(result.ir)).toEqual([])
  })

  it("reads MongoDB's findRaw and declines its aggregateRaw", async () => {
    await workspace.writeSource(
      "src/mongo.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "const prisma = new PrismaClient()",
        "",
        "export async function adults() {",
        "  return prisma.user.findRaw({ filter: { age: { $gt: 25 } } })",
        "}",
        "",
        "export async function registered() {",
        '  return prisma.user.aggregateRaw({ pipeline: [{ $match: { status: "registered" } }] })',
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(symbolNamed(result, "adults").effects).toMatchObject([
      { id: "db.read", target: "prisma.user.findRaw", confidence: "high" },
    ])
    expect(symbolNamed(result, "registered").effects).toEqual([])
    expect(result.ir.stats.declinedCalls).toEqual([
      {
        plugin: "effects-prisma",
        symbolId: "ts:src/mongo.ts#registered",
        target: "prisma.user.aggregateRaw",
        line: 10,
        reason: "effects-plugin:prisma:raw-query",
      },
    ])
  })

  it("records nothing in a file that does not import @prisma/client", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { db } from "./db"',
        "",
        "export async function listUsers() {",
        "  return db.user.findMany()",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(result.ir.symbols.flatMap((s) => s.effects)).toEqual([])
    expect(symbolNamed(result, "listUsers").calls.map((c) => c.target)).toEqual([
      "db.user.findMany",
    ])
  })
})

describe("scan — a Prisma client loaded through CommonJS", () => {
  it.each([
    [
      "a destructuring `require()` at the top of the file",
      "src/users.cjs",
      [
        'const { PrismaClient } = require("@prisma/client")',
        "const prisma = new PrismaClient()",
        "",
        "async function createUser(email) {",
        "  return prisma.user.create({ data: { email } })",
        "}",
        "",
        "module.exports = { createUser }",
      ],
    ],
    [
      "a `require()` inside the function",
      "src/lazy.js",
      [
        "async function createUser(email) {",
        '  const { PrismaClient } = require("@prisma/client")',
        "  const prisma = new PrismaClient()",
        "  return prisma.user.create({ data: { email } })",
        "}",
        "",
        "module.exports = { createUser }",
      ],
    ],
  ])("classifies the call through %s as an ESM import would", async (_label, path, lines) => {
    await workspace.writeSource(path, [...lines, ""].join("\n"))

    expect(symbolNamed(await scanWorkspace(), "createUser").effects).toMatchObject([
      { id: "db.write", target: "prisma.user.create", confidence: "high" },
    ])
  })
})

describe("scan — a receiver declared with Prisma's own type, whatever it is called", () => {
  it.each([
    ["a client's transaction", "store: PrismaClient", "this.store.$transaction([])", "high"],
    ["a model's delegate", "users: Prisma.UserDelegate", "this.users.findMany()", "high"],
    [
      "a delegate read off a typed client, which is the receiver the call names",
      "store: PrismaClient",
      "this.store.user.findMany()",
      "medium",
    ],
  ])("grades %s", async (_case, parameter, call, confidence) => {
    await workspace.writeSource(
      "src/accounts.ts",
      [
        'import { Prisma, PrismaClient } from "@prisma/client"',
        "",
        "export class Accounts {",
        `  constructor(private readonly ${parameter}) {}`,
        "",
        "  run() {",
        `    return ${call}`,
        "  }",
        "}",
        "",
      ].join("\n"),
    )

    const run = symbolNamed(await scanWorkspace(), "Accounts.run")

    expect(run.effects.map((effect) => [effect.target, effect.confidence])).toEqual([
      [call.slice(0, call.indexOf("(")), confidence],
    ])
  })
})

describe("scan — a Map beside the client that shares the delegate verbs", () => {
  it("records a Map delete at medium and the client's own delete at high", async () => {
    await workspace.writeSource(
      "src/repo.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export class Repo {",
        "  private prisma = new PrismaClient()",
        "  private cache = { items: new Map<string, string>() }",
        "  evict(key: string) {",
        "    this.cache.items.delete(key)",
        "  }",
        "  async removeUser(id: string) {",
        "    return this.prisma.user.delete({ where: { id } })",
        "  }",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(symbolNamed(result, "Repo.evict").effects).toMatchObject([
      { id: "db.write", target: "this.cache.items.delete", confidence: "medium" },
    ])
    expect(symbolNamed(result, "Repo.removeUser").effects).toMatchObject([
      { id: "db.write", target: "this.prisma.user.delete", confidence: "high" },
    ])
  })

  it("leaves a delete keyed by a literal, quoted or in backticks, as a call", async () => {
    await workspace.writeSource(
      "src/repo.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export class Repo {",
        "  private prisma = new PrismaClient()",
        "  private cache = { items: new Map<string, string>() }",
        "  evictSession(id: string) {",
        '    this.cache.items.delete("session")',
        "    this.cache.items.delete(`session`)",
        `    this.cache.items.delete(\`session:\${id}\`)`,
        "  }",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()
    const evictSession = symbolNamed(result, "Repo.evictSession")

    expect(evictSession.calls.map((c) => [c.target, c.line])).toEqual([
      ["this.cache.items.delete", 7],
      ["this.cache.items.delete", 8],
    ])
    expect(evictSession.effects).toMatchObject([
      { id: "db.write", target: "this.cache.items.delete", line: 9, confidence: "medium" },
    ])
  })
})

describe("scanWith — a classifier slower than the scan's default budget", () => {
  const overrunMs = DEFAULT_CLASSIFY_TIMEOUT_MS + 30
  const slowPrisma: EffectPlugin = {
    manifest: prismaEffectsPlugin.manifest,
    init: async () => {},
    classify(call, ctx) {
      spend(overrunMs)
      return prismaEffectsPlugin.classify(call, ctx)
    },
  }

  it("records no overrun when the suite sets no budget of its own", async () => {
    await workspace.writeSource(
      "src/invoices.ts",
      [
        'import { PrismaClient } from "@prisma/client"',
        "",
        "export async function createInvoice(prisma: PrismaClient, data: unknown) {",
        "  return prisma.invoice.create({ data })",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      effects: [slowPrisma],
    })

    expect(result.ir.stats.effectClassifyTimeouts).toBeUndefined()
    expect(symbolNamed(result, "createInvoice").effects).toMatchObject([
      { id: "db.write", target: "prisma.invoice.create" },
    ])
  })
})
