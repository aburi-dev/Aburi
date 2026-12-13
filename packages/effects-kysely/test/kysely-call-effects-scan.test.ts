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
      "export async function purgeGone() {",
      '  return await db.with("gone", (qb) => qb.deleteFrom("person").returningAll()).selectFrom("gone").selectAll().execute()',
      "}",
      "",
      "export async function auditLog(entry: string) {",
      '  const scoped = reporting.withSchema("audit")',
      '  await scoped.insertInto("log").values({ entry }).execute()',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/vendor.ts",
    'export { Kysely, type SchemaModule } from "kysely"\n',
  )
  await workspace.writeSource(
    "src/archive-db.ts",
    [
      'import { Kysely } from "./vendor"',
      "",
      "export const archive = new Kysely<Database>({ dialect })",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/prisma.ts",
    'import { PrismaClient } from "@prisma/client"\nexport const db = new PrismaClient()\n',
  )
  await workspace.writeSource(
    "src/elsewhere.ts",
    [
      'import type { ReadonlyKysely } from "kysely/readonly"',
      'import { archive } from "./archive-db"',
      'import { db } from "./prisma"',
      'import type { Kysely } from "./vendor"',
      "",
      "export const readonlyReplica: ReadonlyKysely<Database> = archive",
      "",
      "export async function archivePerson(id: number) {",
      '  await archive.deleteFrom("person").where("id", "=", id).execute()',
      "}",
      "",
      "export async function besidePrisma(db: Kysely<Database>) {",
      '  return await db.selectFrom("person").selectAll().execute()',
      "}",
      "",
      "export async function eachTenant(tenants: readonly Tenant[]) {",
      '  for (const db of tenants) await db.selectFrom("person").selectAll().execute()',
      "}",
      "",
      "export class ScopedRepository {",
      "  constructor(private readonly store: Kysely<Database>) {}",
      "",
      "  async purge() {",
      '    await this.store.withSchema("audit").deleteFrom("log").execute()',
      '    await this.store.schema.dropTable("log").execute()',
      "  }",
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/replica-reads.ts",
    [
      'import { readonlyReplica } from "./elsewhere"',
      "",
      "export async function replicaPeople() {",
      '  return await readonlyReplica.selectFrom("person").selectAll().execute()',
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
    "src/migrations/002-audit.ts",
    [
      'import { type Kysely, type SchemaModule, sql } from "kysely"',
      "",
      "export async function createAudit(db: Kysely<unknown>): Promise<void> {",
      "  const { schema } = db",
      '  await schema.createSchema("audit").execute()',
      '  await db.withSchema("audit").schema.createTable("log").execute()',
      "  await sql`create function touch() returns trigger as $$ begin new.updated = now(); return new; end; $$ language plpgsql`.execute(db)",
      "}",
      "",
      "export async function dropAudit(schema: SchemaModule): Promise<void> {",
      '  await schema.dropSchema("audit").execute()',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/migrate.ts",
    [
      'import { FileMigrationProvider, Migrator } from "kysely/migration"',
      'import { db } from "./db"',
      "",
      "export async function migrate() {",
      "  const migrator = new Migrator({ db, provider: new FileMigrationProvider({ folder }) })",
      "  return await migrator.migrateToLatest()",
      "}",
      "",
      "export async function rollBack() {",
      "  const migrator = new Migrator({ db, provider: new FileMigrationProvider({ folder }) })",
      '  return await migrator.migrateTo("001-person", { allowUnorderedMigrations: true })',
      "}",
      "",
    ].join("\n"),
  )
  await workspace.writeSource(
    "src/reports.ts",
    [
      'import { CompiledQuery, type RawBuilder, sql } from "kysely"',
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
      "  const compiled = sql`delete from person`",
      "  await db.executeQuery(compiled.compile(db))",
      "  const typed = sql`delete from person`.$castTo<{ id: number }>()",
      "  await typed.execute(db)",
      "  const declared: RawBuilder<unknown> = sql`delete from person`",
      "  await declared.execute(db)",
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

  it("reads a statement built on a CTE off the client, and the CTE's own at medium where the file only reaches Kysely", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "recentPeople")).toEqual([
      ["db.read", "db.with.selectFrom", "high", read("recent")],
      ["db.read", "qb.selectFrom", "medium", read("person")],
    ])
    expect(effectsOf(result, "purgeGone")).toEqual([
      ["db.read", "db.with.selectFrom", "high", read("gone")],
      ["db.write", "qb.deleteFrom", "medium", write("person")],
    ])
  })

  it("reads a statement built on a const that holds what hands the client on off the client", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "auditLog")).toEqual([
      ["db.write", "scoped.insertInto", "high", write("log")],
    ])
  })

  it("places a client by its type or its value before it asks the file's imports, and a name a scope declares by the file's imports whole", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "archivePerson")).toEqual([
      ["db.write", "archive.deleteFrom", "high", write("person")],
    ])
    expect(effectsOf(result, "besidePrisma")).toEqual([
      ["db.read", "db.selectFrom", "high", read("person")],
    ])
    expect(effectsOf(result, "eachTenant")).toEqual([
      ["db.read", "db.selectFrom", "high", read("person")],
    ])
    expect(effectsOf(result, "replicaPeople")).toEqual([
      ["db.read", "readonlyReplica.selectFrom", "high", read("person")],
    ])
  })

  it("places a typed client behind withSchema or schema as the file's imports place its name", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "ScopedRepository.purge")).toEqual([
      ["db.write", "this.store.withSchema.deleteFrom", "medium", write("log")],
      ["db.migration", "this.store.schema.dropTable", "medium", migration("log")],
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

  it("records a schema module held apart from its client, and a function whose body holds semicolons", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "createAudit")).toEqual([
      ["db.migration", "schema.createSchema", "medium", migration("audit")],
      ["db.migration", "db.withSchema.schema.createTable", "high", migration("log")],
      ["db.migration", "sql", "high", migration("*")],
    ])
    expect(effectsOf(result, "dropAudit")).toEqual([
      ["db.migration", "schema.dropSchema", "high", migration("audit")],
    ])
  })

  it("records running the migrations", async () => {
    const result = await scanWorkspace()
    expect(effectsOf(result, "migrate")).toEqual([
      ["db.migration", "migrator.migrateToLatest", "high", migration("*")],
    ])
    expect(effectsOf(result, "rollBack")).toEqual([
      ["db.migration", "migrator.migrateTo", "high", migration("*")],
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

  it("declines a statement whose text it cannot read, or run off a const, and leaves a fragment alone", async () => {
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
      ["ts:src/reports.ts#adHoc", "compiled.compile", 22, "effects-plugin:kysely:raw-sql"],
      ["ts:src/reports.ts#adHoc", "typed.execute", 24, "effects-plugin:kysely:raw-sql"],
      ["ts:src/reports.ts#adHoc", "declared.execute", 26, "effects-plugin:kysely:raw-sql"],
    ])
  })

  it("writes a Document the IR schema accepts", async () => {
    const result = await scanWorkspace()
    expect(irSchemaViolations(result.ir)).toEqual([])
  })
})
