import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { irSchemaViolations, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { kyselyEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("kysely-call-effects")

const effectsOf = (result: Awaited<ReturnType<typeof scanWith>>, name: string) =>
  symbolNamed(result, name).effects.map((effect) => [
    effect.id,
    effect.target,
    effect.confidence,
    effect.derivedBy,
  ])

const read = (table: string) => `effects-plugin:kysely:read:${table}`
const write = (table: string) => `effects-plugin:kysely:write:${table}`
const migration = (name: string) => `effects-plugin:kysely:migration:${name}`
const TX = "effects-plugin:kysely:tx"

beforeEach(async () => {
  await workspace.writeSource(
    "src/db.ts",
    [
      'import { Kysely, PostgresDialect } from "kysely"',
      'import type { Database } from "./types"',
      "",
      "export const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) })",
      "export const reporting: Kysely<Database> = db.withSchema('reporting')",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/people.ts",
    [
      'import { db, reporting } from "./db"',
      "",
      "export async function findPerson(id: number) {",
      '  return await db.selectFrom("person").selectAll().where("id", "=", id).executeTakeFirst()',
      "}",
      "",
      "export async function addPerson(name: string) {",
      '  return await db.insertInto("person as p").values({ name }).returningAll().execute()',
      "}",
      "",
      "export async function renamePerson(id: number, name: string) {",
      '  await db.updateTable("person").set({ name }).where("id", "=", id).execute()',
      "}",
      "",
      "export async function syncPets(owner: number) {",
      '  await db.deleteFrom("pet").where("owner_id", "=", owner).execute()',
      '  await db.mergeInto("pet as target").using("pet_import as source", "source.id", "target.id").whenMatched().thenDelete().execute()',
      '  await db.replaceInto("person").values({ id: owner }).execute()',
      "}",
      "",
      "export async function countPeople(table: string) {",
      '  return await reporting.selectFrom(table).select((eb) => eb.fn.countAll().as("n")).execute()',
      "}",
      "",
      "export async function adopt(petId: number, owner: number) {",
      "  await db.transaction().execute(async (trx) => {",
      '    await trx.updateTable("pet").set({ owner_id: owner }).where("id", "=", petId).execute()',
      '    await trx.insertInto("adoption").values({ petId, owner }).execute()',
      "  })",
      "}",
      "",
      "export async function recentPeople() {",
      '  return await db.with("recent", (qb) => qb.selectFrom("person").selectAll()).selectFrom("recent").selectAll().execute()',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/repository.ts",
    [
      'import type { Kysely } from "kysely"',
      'import type { Database } from "./types"',
      "",
      "export class PersonRepository {",
      "  constructor(private readonly store: Kysely<Database>) {}",
      "",
      "  async find(id: number) {",
      '    return await this.store.selectFrom("person").selectAll().where("id", "=", id).execute()',
      "  }",
      "",
      "  async controlled() {",
      "    const trx = await this.store.startTransaction().execute()",
      '    await trx.insertInto("person").values({ name: "a" }).execute()',
      "    await trx.commit().execute()",
      "  }",
      "}",
      "",
      "export async function viaGateway(gateway: Gateway) {",
      '  return await gateway.selectFrom("person").select((eb) => eb.selectFrom("pet").select("id").as("pet")).execute()',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/migrations/001-person.ts",
    [
      'import { type Kysely, sql } from "kysely"',
      "",
      "export async function up(db: Kysely<unknown>): Promise<void> {",
      '  await db.schema.createTable("person").addColumn("id", "serial", (col) => col.primaryKey()).execute()',
      '  await db.schema.withSchema("audit").createIndex("person_name").on("person").column("name").execute()',
      "  await sql`update person set name = trim(name)`.execute(db)",
      "}",
      "",
      "export async function down(db: Kysely<unknown>): Promise<void> {",
      '  await db.schema.dropTable("person").execute()',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/migrate.ts",
    [
      'import { FileMigrationProvider, Migrator } from "kysely"',
      'import { db } from "./db"',
      "",
      "export async function migrate() {",
      "  const migrator = new Migrator({ db, provider: new FileMigrationProvider({ folder }) })",
      "  return await migrator.migrateToLatest()",
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/reports.ts",
    [
      'import { CompiledQuery, sql } from "kysely"',
      'import { db } from "./db"',
      "",
      "export async function totals(day: string) {",
      `  return await sql<{ n: number }>\`select count(*) as n from person where created = \${day}\`.execute(db)`,
      "}",
      "",
      "export async function purge() {",
      "  await sql`delete from person where archived`.execute(db)",
      '  await sql.raw("truncate pet").execute(db)',
      '  await db.executeQuery(CompiledQuery.raw("insert into audit default values"))',
      "  await sql`commit`.execute(db)",
      "}",
      "",
      "export async function adHoc(statement: string) {",
      "  await sql.raw(statement).execute(db)",
      "  const later = sql`select 1`",
      "  await later.execute(db)",
      `  await sql\`\${sql.raw(statement)} from person\`.execute(db)`,
      "  await sql`select 1; delete from person`.execute(db)",
      "}",
      "",
      "export function filtered(column: string) {",
      `  return db.selectFrom("person").where(sql\`lower(\${sql.ref(column)})\`, "=", "x").selectAll()`,
      "}",
      "",
    ].join("\n"),
  )
})

const scanWorkspace = () =>
  scanWith(workspace.root, { languages: [langTypescriptPlugin], effects: [kyselyEffectsPlugin] })

describe("scan — Kysely queries", () => {
  it("records each statement once, at the call that names its table, on a client another module makes", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "findPerson")).toEqual([
      ["db.read", "db.selectFrom", "high", read("person")],
    ])
    expect(effectsOf(result, "addPerson")).toEqual([
      ["db.write", "db.insertInto", "high", write("person")],
    ])
    expect(effectsOf(result, "renamePerson")).toEqual([
      ["db.write", "db.updateTable", "high", write("person")],
    ])
    expect(effectsOf(result, "syncPets")).toEqual([
      ["db.write", "db.deleteFrom", "high", write("pet")],
      ["db.write", "db.mergeInto", "high", write("pet")],
      ["db.write", "db.replaceInto", "high", write("person")],
    ])
  })

  it("places a client by what the module that exports it declares it to be, whatever it is called", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "countPeople")).toEqual([
      ["db.read", "reporting.selectFrom", "high", read("*")],
    ])
  })

  it("records a transaction beside the statements run in it", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "adopt")).toEqual([
      ["db.transaction", "db.transaction", "high", TX],
      ["db.write", "trx.updateTable", "high", write("pet")],
      ["db.write", "trx.insertInto", "high", write("adoption")],
    ])
  })

  it("reads a statement built on a CTE off the client, and leaves the CTE's builder to the file's import", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "recentPeople")).toEqual([
      ["db.read", "db.with.selectFrom", "high", read("recent")],
    ])
  })

  it("places a receiver by its declared type, and one it cannot place at medium where the file imports Kysely", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "PersonRepository.find")).toEqual([
      ["db.read", "this.store.selectFrom", "high", read("person")],
    ])
    expect(effectsOf(result, "PersonRepository.controlled")).toEqual([
      ["db.transaction", "this.store.startTransaction", "high", TX],
      ["db.write", "trx.insertInto", "high", write("person")],
    ])
    expect(effectsOf(result, "viaGateway")).toEqual([
      ["db.read", "gateway.selectFrom", "medium", read("person")],
      ["db.read", "eb.selectFrom", "medium", read("pet")],
    ])
  })
})

describe("scan — Kysely schema changes and migrations", () => {
  it("records each schema change, and a statement the migration runs as raw SQL", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "up")).toEqual([
      ["db.migration", "db.schema.createTable", "high", migration("person")],
      ["db.migration", "db.schema.withSchema.createIndex", "high", migration("person_name")],
      ["db.write", "sql", "high", write("*")],
    ])
    expect(effectsOf(result, "down")).toEqual([
      ["db.migration", "db.schema.dropTable", "high", migration("person")],
    ])
  })

  it("records running the migrations", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "migrate")).toEqual([
      ["db.migration", "migrator.migrateToLatest", "high", migration("*")],
    ])
  })
})

describe("scan — raw SQL through Kysely", () => {
  it("reads a statement run in place by its leading keyword", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "totals")).toEqual([["db.read", "sql", "high", read("*")]])
    expect(effectsOf(result, "purge")).toEqual([
      ["db.write", "sql", "high", write("*")],
      ["db.write", "sql.raw", "high", write("*")],
      ["db.write", "CompiledQuery.raw", "high", write("*")],
    ])
  })

  it("declines a statement whose text it cannot read, and leaves a fragment alone", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "adHoc")).toEqual([])
    expect(effectsOf(result, "filtered")).toEqual([
      ["db.read", "db.selectFrom", "high", read("person")],
    ])
    expect(
      result.ir.stats.declinedCalls?.map(({ symbolId, target, line, reason }) => [
        symbolId,
        target,
        line,
        reason,
      ]),
    ).toEqual([
      ["ts:src/reports.ts#adHoc", "sql.raw", 16, "effects-plugin:kysely:raw-sql"],
      ["ts:src/reports.ts#adHoc", "later.execute", 18, "effects-plugin:kysely:raw-sql"],
      ["ts:src/reports.ts#adHoc", "sql", 19, "effects-plugin:kysely:raw-sql"],
      ["ts:src/reports.ts#adHoc", "sql", 20, "effects-plugin:kysely:raw-sql"],
    ])
  })

  it("writes a Document the IR schema accepts", async () => {
    const result = await scanWorkspace()
    expect(irSchemaViolations(result.ir)).toEqual([])
  })
})
