import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { irSchemaViolations, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { drizzleEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("drizzle-call-effects")

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [drizzleEffectsPlugin] })

describe("scan — Drizzle calls in a service file", () => {
  beforeEach(async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { drizzle } from "drizzle-orm/postgres-js"',
        'import { users } from "./schema"',
        "",
        "type Db = ReturnType<typeof drizzle>",
        "",
        "export async function listUsers(db: Db) {",
        '  report("listing")',
        "  return await db.select().from(users).where(undefined).orderBy(undefined)",
        "}",
        "",
        "export async function createUser(db: Db) {",
        '  return await db.insert(users).values({ name: "x" }).returning()',
        "}",
        "",
        "export async function renameUser(db: Db) {",
        '  return await db.update(users).set({ name: "y" }).where(undefined)',
        "}",
        "",
        "export async function removeAll(db: Db) {",
        "  return await db.delete(",
        "    users, // soft delete is not used here",
        "  )",
        "}",
        "",
        "export async function listByGateway(gateway: Db) {",
        "  return await gateway.select().from(users)",
        "}",
        "",
        "export async function listWithPosts(db: Db) {",
        "  return await db.query.users.findMany({ limit: 10 })",
        "}",
        "",
        "export class UserService {",
        "  constructor(private readonly db: Db) {}",
        "  async first() {",
        "    return await this.db.query.users.findFirst()",
        "  }",
        "}",
        "",
        "export async function moveUser(db: Db) {",
        "  return db.transaction(async (tx) => {",
        '    return tx.insert(users).values({ name: "z" })',
        "  })",
        "}",
        "",
        "export async function bulk(db: Db) {",
        "  return await db.batch([",
        '    db.insert(users).values({ name: "a" }),',
        '    db.insert(users).values({ name: "b" }),',
        "  ])",
        "}",
        "",
      ].join("\n"),
    )
  })

  it("records one effect per fluent chain, on the call at its root", async () => {
    const result = await scanWorkspace()

    expect(symbolNamed(result, "listUsers").effects).toMatchObject([
      {
        id: "db.read",
        target: "db.select",
        confidence: "high",
        derivedBy: "effects-plugin:drizzle:read",
      },
    ])
    expect(symbolNamed(result, "createUser").effects).toMatchObject([
      { id: "db.write", target: "db.insert", derivedBy: "effects-plugin:drizzle:write" },
    ])
    expect(symbolNamed(result, "renameUser").effects).toMatchObject([
      { id: "db.write", target: "db.update" },
    ])
  })

  it("keeps a write whose argument list carries a comment at high", async () => {
    const result = await scanWorkspace()

    expect(symbolNamed(result, "removeAll").effects).toMatchObject([
      { id: "db.write", target: "db.delete", confidence: "high" },
    ])
  })

  it("records a query on a binding it does not recognize at medium rather than dropping it", async () => {
    const result = await scanWorkspace()

    expect(symbolNamed(result, "listByGateway").effects).toMatchObject([
      { id: "db.read", target: "gateway.select", confidence: "medium" },
    ])
  })

  it("reads the relational query API, on a parameter or on a field, as db.read", async () => {
    const result = await scanWorkspace()

    expect(symbolNamed(result, "listWithPosts").effects).toMatchObject([
      { id: "db.read", target: "db.query.users.findMany", confidence: "high" },
    ])
    expect(symbolNamed(result, "UserService.first").effects).toMatchObject([
      { id: "db.read", target: "this.db.query.users.findFirst", confidence: "high" },
    ])
  })

  it("records a transaction or a batch beside the writes inside it", async () => {
    const result = await scanWorkspace()

    expect(symbolNamed(result, "moveUser").effects).toMatchObject([
      { id: "db.transaction", target: "db.transaction", derivedBy: "effects-plugin:drizzle:tx" },
      { id: "db.write", target: "tx.insert", confidence: "high" },
    ])
    expect(symbolNamed(result, "bulk").effects).toMatchObject([
      { id: "db.transaction", target: "db.batch" },
      { id: "db.write", target: "db.insert" },
      { id: "db.write", target: "db.insert" },
    ])
  })
})

describe("scan — raw SQL on a Drizzle client", () => {
  it("reads what a statement it can see the text of does, and declines any other", async () => {
    await workspace.writeSource(
      "src/reports.ts",
      [
        'import { sql } from "drizzle-orm"',
        'import { db } from "./db"',
        "",
        "export async function totals(id: string) {",
        `  return db.execute(sql<Total>\`SELECT sum(amount) FROM invoice WHERE user_id = \${id}\`)`,
        "}",
        "",
        "export async function purge() {",
        "  await db.transaction(async (tx) => {",
        '    await tx.execute(sql.raw("DELETE FROM session"))',
        "  })",
        "}",
        "",
        "export async function adHoc(id: string) {",
        `  const statement = sql\`DELETE FROM session WHERE id = \${id}\``,
        "  await db.transaction(async (tx) => {",
        "    await tx.execute(statement)",
        "  })",
        "  await db.execute(statementOf`SELECT 1`)",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    const read = (symbol: string) =>
      symbolNamed(result, symbol).effects.map(({ id, target, clauses }) => [id, target, clauses])
    expect(read("totals")).toEqual([["db.read", "db.execute", ["select", "where"]]])
    expect(read("purge")).toEqual([
      ["db.transaction", "db.transaction", undefined],
      ["db.write", "tx.execute", ["delete"]],
    ])
    expect(read("adHoc")).toEqual([["db.transaction", "db.transaction", undefined]])
    const declined = (target: string, line: number) => ({
      plugin: "effects-drizzle",
      symbolId: "ts:src/reports.ts#adHoc",
      target,
      line,
      reason: "effects-plugin:drizzle:raw-sql",
    })
    expect(result.ir.stats.declinedCalls).toEqual([
      declined("tx.execute", 17),
      declined("db.execute", 19),
    ])
    expect(symbolNamed(result, "adHoc").calls.map((c) => c.target)).toContain("tx.execute")
    expect(irSchemaViolations(result.ir)).toEqual([])
  })
})

describe("scan — Drizzle on SQLite", () => {
  it("reads the statement each SQLite runner is handed, and a CTE's query at high", async () => {
    await workspace.writeSource(
      "src/sqlite.ts",
      [
        'import { sql } from "drizzle-orm"',
        'import { drizzle } from "drizzle-orm/libsql"',
        'import { integer, sqliteTable } from "drizzle-orm/sqlite-core"',
        "",
        'const users = sqliteTable("users", { id: integer("id") })',
        'const db = drizzle(process.env.DB_URL ?? "")',
        "",
        "export async function purge(id: number) {",
        `  await db.run(sql\`DELETE FROM users WHERE id = \${id}\`)`,
        "}",
        "",
        "export async function all() {",
        "  return db.all(sql`SELECT * FROM users`)",
        "}",
        "",
        "export async function first() {",
        "  return db.get(sql`SELECT * FROM users LIMIT 1`)",
        "}",
        "",
        "export async function ids() {",
        "  return db.values(sql`SELECT id FROM users`)",
        "}",
        "",
        "export async function viaCte() {",
        '  const sq = db.$with("sq").as(db.select().from(users))',
        "  return db.with(sq).select().from(sq)",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(
      ["all", "first", "ids", "purge"].map((name) =>
        symbolNamed(result, name).effects.map((e) => [e.id, e.target, e.clauses]),
      ),
    ).toEqual([
      [["db.read", "db.all", ["select"]]],
      [["db.read", "db.get", ["limit", "select"]]],
      [["db.read", "db.values", ["select"]]],
      [["db.write", "db.run", ["delete", "where"]]],
    ])
    expect(result.ir.stats.declinedCalls).toBeUndefined()
    expect(
      symbolNamed(result, "viaCte").effects.map((e) => [e.id, e.target, e.confidence]),
    ).toEqual([
      ["db.read", "db.select", "high"],
      ["db.read", "db.with.select", "high"],
    ])
    expect(irSchemaViolations(result.ir)).toEqual([])
  })
})

describe("scan — a file that does not import drizzle-orm", () => {
  it("records nothing, though the calls are spelled like Drizzle's", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        'import { Kysely } from "kysely"',
        "",
        "export async function listUsers(db: Kysely<unknown>) {",
        "  await db.execute(statement)",
        "  return db.select().from(users)",
        "}",
        "",
      ].join("\n"),
    )

    const result = await scanWorkspace()

    expect(result.ir.symbols.flatMap((s) => s.effects)).toEqual([])
    expect(result.ir.stats.declinedCalls).toBeUndefined()
    expect(symbolNamed(result, "listUsers").calls.map((c) => c.target)).toEqual(
      expect.arrayContaining(["db.execute", "db.select"]),
    )
  })
})
