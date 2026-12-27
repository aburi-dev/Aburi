import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { knexEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("knex-effects")

/** What `id` does: each effect's id, table, confidence and clauses, and what was declined. */
async function read(files: Record<string, readonly string[]>, id = "ts:src/a.ts#run") {
  const { effects, declined } = await readEffects(
    workspace,
    { languages: [langTypescriptPlugin], effects: [knexEffectsPlugin] },
    Object.fromEntries(Object.entries(files).map(([name, lines]) => [`src/${name}`, lines])),
    id,
  )
  return { effects: effects.map(effectLine), declined }
}

const INSTANCE = ['import knex from "knex"', 'const it = knex({ client: "pg" })']

const running = (header: readonly string[], ...body: string[]) => ({
  "a.ts": [...header, "export async function run(id: string, input: Input) {", ...body, "}"],
})

describe("scan — a statement built with Knex", () => {
  it.each<[string, string, string]>([
    [
      "a read, by its conditions",
      'await it("users").where({ team: id, active: true }).whereNull("deleted_at").first()',
      "db.read it read:users high first where.active where.team whereNull.deleted_at",
    ],
    ["every row of a table", 'await it("users")', "db.read it read:users high"],
    [
      "a read, by its columns",
      'await it("users as u").select("u.id", "email as contact", it.ref("a"))',
      "db.read it read:users high select.* select.email select.u.id",
    ],
    [
      "a comparison by its operator, equality by none",
      'await it("users").where("age", ">=", 21).andWhere("team", "=", id).orWhere("id", id)',
      "db.read it read:users high orWhere.id where.age.>= where.team",
    ],
    [
      "a condition of its own, which spells no column",
      'await it("users").where((qb) => qb.where("a", 1)).whereRaw("b = ?", [id])',
      "db.read it read:users high where.* whereRaw",
    ],
    [
      "the table named down the chain, under another name",
      'await it.select("id").from({ u: "users" }).orderBy("id", "desc").limit(3)',
      "db.read it.select read:users high limit orderBy.id select.id",
    ],
    [
      "a join",
      'await it("users").leftJoin("orders as o", "o.user_id", "users.id").count("* as total")',
      "db.read it read:users high count.* leftJoin.orders",
    ],
    [
      "a table the source does not spell",
      "await it(input.table).where(input)",
      "db.read it read:* high where.*",
    ],
    [
      "an insert, by what it writes",
      'await it("users").insert({ name: id }).onConflict("email").merge()',
      "db.write it write:users high insert.name merge onConflict.email",
    ],
    [
      "an insert into a table named after it",
      'await it.insert(input).into("users").returning("id")',
      "db.write it.insert write:users high insert.* returning.id",
    ],
    [
      "an update, by what it matches and what it sets",
      'await it("users").where({ id }).update({ name: 1 })',
      "db.write it write:users high update.name where.id",
    ],
    [
      "an increment",
      'await it("users").where({ id }).increment("visits", 1)',
      "db.write it write:users high increment.visits where.id",
    ],
    [
      "a delete",
      'await it("users").where({ id }).del()',
      "db.write it write:users high delete where.id",
    ],
    [
      "rows written some at a time",
      'await it.batchInsert("users", input.rows, 100).returning("id")',
      "db.write it.batchInsert write:users high insert.* returning.id",
    ],
    [
      "a schema's table",
      'await it.withSchema("audit").from("log").insert({ id })',
      "db.write it.withSchema write:log high insert.id withSchema.audit",
    ],
    [
      "a statement on a query that is empty yet",
      'await it.queryBuilder().select("id").from("users")',
      "db.read it.queryBuilder.select read:users high select.id",
    ],
  ])("reads %s", async (_label, statement, effect) => {
    expect(await read(running(INSTANCE, statement))).toEqual({ effects: [effect], declined: [] })
  })

  it("reads each statement one is built from", async () => {
    const statement = 'await it("a").whereIn("id", it("b").select("a_id")).update({ on: id })'
    expect((await read(running(INSTANCE, statement))).effects).toEqual([
      "db.write it write:a high update.on whereIn.id",
      "db.read it read:b high select.a_id",
    ])
  })

  it.each<[string, readonly string[], readonly string[]]>([
    [
      "narrowed on the way",
      ['const query = db("users")', 'if (id) query.where("a", id)', "return query.limit(3)"],
      ["db.read db read:users high"],
    ],
    [
      "changed to a write",
      ['const query = db("users").where({ id })', "await query.update({ name: 1 })"],
      ["db.read db read:users high where.id", "db.write query.update write:users high update.name"],
    ],
    [
      "copied",
      ['const query = db("users").where({ id })', 'return query.clone().count("id")'],
      ["db.read db read:users high where.id", "db.read query.clone read:users high count.id"],
    ],
    [
      "only set up",
      ['const audit = db.withSchema("audit")', 'await audit.from("log").select("id")'],
      ["db.read audit.from read:log high select.id"],
    ],
    [
      "narrowed after its schema is named",
      [
        'const query = db("users").withSchema("audit")',
        "if (id) query.where({ id })",
        "return query",
      ],
      ["db.read db read:users high withSchema.audit"],
    ],
    [
      "in a schema, copied",
      ['const query = db("users").withSchema("audit")', 'return query.clone().count("id")'],
      [
        "db.read db read:users high withSchema.audit",
        "db.read query.clone read:users high count.id",
      ],
    ],
  ])("reads a query a `const` holds, %s", async (_label, body, effects) => {
    const header = ['import knex from "knex"', "const db = knex(config)"]
    expect((await read(running(header, ...body))).effects).toEqual(effects)
  })

  it.each<[string, Record<string, readonly string[]>, string?]>([
    [
      "that a `const` holds",
      running(INSTANCE, 'const q = it("users")', "q.where({ id })", "await q.update({ name: id })"),
    ],
    [
      "declared with a type",
      running(
        ['import type { Knex } from "knex"', "let store: Knex"],
        'const q = store("users")',
        "await q.update({ name: id })",
      ),
    ],
    [
      "a class is handed",
      {
        "a.ts": [
          'import type { Knex } from "knex"',
          "export class Users {",
          "  constructor(private readonly reader: Knex) {}",
          '  async run(id: string) { const q = this.reader("users"); await q.update({ name: id }) }',
          "}",
        ],
      },
      "ts:src/a.ts#Users.run",
    ],
    [
      "another module makes",
      {
        "db.ts": ['import knex from "knex"', "export const store = knex(config)"],
        ...running(
          ['import { store } from "./db"'],
          'const q = store("users")',
          "await q.update({ name: id })",
        ),
      },
    ],
  ])("reads a write on a query of an instance %s, whatever its name", async (_label, files, id) => {
    const { effects } = await read(files, id)
    expect(effects.at(-1)).toBe("db.write q.update write:users high update.name")
  })

  it.each<[string, string, readonly string[]]>([
    [
      "a method of an array",
      'return (await it("users").pluck("email")).join(",")',
      ["db.read it read:users high pluck.email"],
    ],
    [
      "a method of a row",
      'const row = await it("users").where({ id }).first()\nrow.delete()',
      ["db.read it read:users high first where.id"],
    ],
    [
      "a method of the rows of an instance known by its name",
      'const { db } = input\nconst rows = await db("users")\nrows.with(0, id)',
      ["db.read db read:users medium"],
    ],
  ])("reads %s an awaited statement gave as no statement", async (_label, body, effects) => {
    expect((await read(running(INSTANCE, body))).effects).toEqual(effects)
  })

  it.each([
    ["a write", 'return it("users").where({ id }).update({ name: 1 }).toQuery()'],
    ["a read", 'log(it("users").where({ id }).toSQL().toNative())'],
    ["a statement of SQL", 'return it.raw("delete from users").toString()'],
    ["a change of the schema", 'return it.schema.dropTable("users").toQuery()'],
  ])("reads nothing of %s that is spelled and not sent", async (_label, statement) => {
    expect(await read(running(INSTANCE, statement))).toEqual({ effects: [], declined: [] })
  })

  it.each<[string, string, string]>([
    ["read", 'await it.raw("select id from users where id = ?", [id])', "read:* high select where"],
    ["write", "await it.raw('update users set a = ?', [id])", "write:* high update"],
    ["migration", 'await it.schema.raw("create index a on b (c)")', "migration:* high create"],
  ])("reads a statement of SQL as the %s it is", async (effect, statement, line) => {
    const { effects, declined } = await read(running(INSTANCE, statement))
    expect(effects).toEqual([expect.stringMatching(new RegExp(`^db.${effect} it.*raw `))])
    expect(effects[0]?.endsWith(line)).toBe(true)
    expect(declined).toEqual([])
  })

  it.each<[string, string, readonly string[]]>([
    [
      "a statement it cannot read",
      "await it.raw(input.sql)",
      ["it.raw effects-plugin:knex:raw-sql"],
    ],
    [
      "one that is waited for no longer than a while",
      "await it.raw(input.sql).timeout(1000)",
      ["it.raw effects-plugin:knex:raw-sql"],
    ],
    ["a piece of another", 'return it.raw("count(*)")', []],
    ["the end of a transaction", 'await it.raw("commit")', []],
  ])("claims nothing of %s", async (_label, statement, declined) => {
    expect(await read(running(INSTANCE, statement))).toEqual({ effects: [], declined })
  })
})

describe("scan — the rest of an instance", () => {
  it.each<[string, string, readonly string[]]>([
    [
      "each change of a schema",
      'await it.schema.withSchema("a").createTable("users", build).dropTableIfExists("people")',
      [
        "db.migration it.schema.withSchema.createTable.dropTableIfExists migration:people high",
        "db.migration it.schema.withSchema.createTable migration:users high",
      ],
    ],
    [
      "a question to it",
      'if (await it.schema.hasTable("users")) return',
      ["db.read it.schema.hasTable read:users high"],
    ],
    [
      "migrations",
      "await it.migrate.latest()",
      ["db.migration it.migrate.latest migration:* high"],
    ],
    ["seeds", "await it.seed.run()", ["db.write it.seed.run write:* high"]],
    [
      "one made where it is used",
      "await knex(config).migrate.latest()",
      ["db.migration knex.migrate.latest migration:* high"],
    ],
    [
      "a transaction a function is handed",
      'await it.transaction((trx) => trx("users").insert({ id }))',
      ["db.transaction it.transaction tx high", "db.write trx write:users medium insert.id"],
    ],
    [
      "a transaction it promises",
      'const own = await it.transaction()\nawait own("users").insert({ id })\nawait own.commit()',
      ["db.transaction it.transaction tx high", "db.write own write:users high insert.id"],
    ],
  ])("reads %s", async (_label, statement, effects) => {
    expect(await read(running(INSTANCE, statement))).toEqual({ effects, declined: [] })
  })

  it.each([
    ["what makes one", "return knex({ client: id })"],
    ["what it is listened to for", 'it.on("query", log)'],
    ["what ends it", "await it.destroy()"],
    ["a function of the database's", "return it.fn.now()"],
  ])("leaves %s alone", async (_label, statement) => {
    expect(await read(running(INSTANCE, statement))).toEqual({ effects: [], declined: [] })
  })
})

describe("scan — an instance chosen between two", () => {
  const JOINING = [
    'import type { Knex } from "knex"',
    "export class Users {",
    "  constructor(private readonly db: Knex) {}",
    "  async run(id: string, trx?: Knex.Transaction) {",
  ]
  const joining = (...body: string[]) => ({ "a.ts": [...JOINING, ...body, "  }", "}"] })

  it.each<[string, readonly string[], ...string[]]>([
    [
      "`??`",
      ['await (trx ?? this.db)("users").where({ id }).del()'],
      "db.write <computed> write:users high delete where.id",
    ],
    [
      "`||`",
      ['await (trx || this.db)("users").insert({ id })'],
      "db.write <computed> write:users high insert.id",
    ],
    [
      "a condition",
      ['return (trx ? trx : this.db)("users").first()'],
      "db.read <computed> read:users high first",
    ],
    [
      "a method",
      ['return (trx ?? this.db).select("id").from("users")'],
      "db.read <computed>.select read:users high select.id",
    ],
    [
      "a statement of its own",
      ['await (trx ?? this.db).raw("delete from a")'],
      "db.write <computed>.raw write:* high delete",
    ],
    [
      "a `const` that holds the choice",
      ["const conn = trx ?? this.db", 'await conn("users").where({ id }).del()'],
      "db.write conn write:users high delete where.id",
    ],
    [
      "a query held before it runs",
      ['const query = (trx ?? this.db)("users")', "await query.where({ id }).del()"],
      "db.read <computed> read:users high",
      "db.write query.where write:users high delete where.id",
    ],
  ])("reads a statement on one, by %s", async (_label, body, ...effects) => {
    const found = await read(joining(...body), "ts:src/a.ts#Users.run")
    expect(found).toEqual({ effects, declined: [] })
  })

  it("reads one by the side that says what it is", async () => {
    const files = {
      "db.ts": ['import knex from "knex"', "export const store = knex(config)"],
      "a.js": [
        'import { store } from "./db"',
        "export async function run(id, given) {",
        '  await (given || store)("users").where({ id }).del()',
        "}",
      ],
    }
    expect((await read(files, "ts:src/a.js#run")).effects).toEqual([
      "db.write <computed> write:users high delete where.id",
    ])
  })

  it("leaves a choice between two others alone", async () => {
    const files = joining("return (this.cache ?? input.cache).first(id)")
    expect(await read(files, "ts:src/a.ts#Users.run")).toEqual({ effects: [], declined: [] })
  })
})

describe("scan — where an instance comes from", () => {
  const TYPED = 'import type { Knex } from "knex"'

  it.each<[string, Record<string, readonly string[]>, ...string[]]>([
    [
      "a field's type",
      {
        "a.ts": [
          TYPED,
          "export class Users {",
          "  constructor(private readonly it: Knex) {}",
          '  run(id: string) { return this.it("users").where({ id }) }',
          "}",
        ],
      },
      "db.read this.it read:users high where.id",
    ],
    [
      "a parameter's type",
      {
        "a.ts": [
          TYPED,
          "export class Users {",
          '  run(own: Knex.Transaction) { return own("users").delete() }',
          "}",
        ],
      },
      "db.write own write:users high delete",
    ],
    [
      "a query a class holds",
      {
        "a.ts": [
          TYPED,
          "export class Users {",
          '  private table = this.knex("users")',
          "  constructor(private readonly knex: Knex) {}",
          "  run(id: string) { return this.table.where({ id }) }",
          "}",
        ],
      },
      "db.read this.table.where read:users high where.id",
    ],
    [
      "another module",
      {
        "db.ts": ['import knex from "knex"', "export const store = knex(config)"],
        "a.ts": [
          'import { store } from "./db"',
          "export class Users {",
          '  run(id: string) { return store("users").where({ id }) }',
          "}",
        ],
      },
      "db.read store read:users high where.id",
    ],
    [
      "a function of the workspace's",
      {
        "db.ts": ['import knex from "knex"', "let held", "export const getDb = () => held"],
        "a.ts": [
          'import { getDb } from "./db"',
          "export class Users {",
          "  run(id: string) {",
          '    getDb().select("id").from("users")',
          '    getDb()("orders").where({ id })',
          "  }",
          "}",
        ],
      },
      "db.read getDb.select read:users medium select.id",
      "db.read getDb read:orders medium where.id",
    ],
    [
      "`require`, called in place",
      {
        "a.ts": [
          'const knex = require("knex")(config)',
          "export class Users {",
          '  run(id) { return knex("users").where({ id }) }',
          "}",
        ],
      },
      "db.read knex read:users medium where.id",
    ],
    [
      "a framework's context, by a name nothing else goes by",
      {
        "a.ts": [
          "export class Users {",
          '  run(ctx) { return ctx.knex("users").insert(ctx.body) }',
          "}",
        ],
      },
      "db.write ctx.knex write:users medium insert.*",
    ],
  ])("reads one by %s", async (_label, files, ...effects) => {
    expect((await read(files, "ts:src/a.ts#Users.run")).effects).toEqual(effects)
  })

  it.each<[string, string, string]>([
    [
      "a declared one",
      "export async function run(knex: Knex, id: string)",
      "db.write knex write:users high delete where.id",
    ],
    [
      "one no type says anything of",
      "export async function run(knex, id)",
      "db.write knex write:users medium delete where.id",
    ],
  ])("reads a parameter named as the package's export, %s", async (_label, head, effect) => {
    const body = `{ await knex("users").where({ id }).del() }`
    const files = { "a.ts": ['import { knex, Knex } from "knex"', `${head} ${body}`] }
    expect((await read(files)).effects).toEqual([effect])
  })

  it("reads what a migration does with one so named", async () => {
    const files = {
      "a.ts": [
        'import { knex, Knex } from "knex"',
        'export async function run(knex: Knex) { await knex.schema.dropTable("users") }',
      ],
    }
    expect((await read(files)).effects).toEqual([
      "db.migration knex.schema.dropTable migration:users high",
    ])
  })

  it.each([
    [
      "a function handed to another",
      'export const run = asyncHandler(async (req) => { await db("users").where({ id: req.id }).del() })',
      "db.write db write:users high delete where.id",
    ],
    [
      "one it gives a query back from",
      'export const run = cache((id: string) => db("users").where({ id }).first())',
      "db.read db read:users high first where.id",
    ],
    [
      "a member of an object handed to another",
      'export const run = router({ all: procedure.query(async () => db("users").select("id")) })',
      "db.read db read:users high select.id",
    ],
    [
      "the module itself, which waits for it",
      'export const run = await db("users").where({ role: "admin" })',
      "db.read db read:users high where.role",
    ],
  ])("reads what a `const` holds by %s", async (_label, declaration, effect) => {
    const files = { "a.ts": ['import knex from "knex"', "const db = knex(config)", declaration] }
    expect((await read(files)).effects).toEqual([effect])
  })

  it.each<[string, readonly string[], string, string]>([
    [
      "of an instance of its own",
      ['import knex from "knex"', "const it = knex(config)", 'export const users = it("users")'],
      "await users.clone().where({ id }).del()",
      "db.write users.clone write:users high delete where.id",
    ],
    [
      "of an instance it imports",
      ['import { store } from "./store"', 'export const users = store("users")'],
      "return users.where({ id }).first()",
      "db.read users.where read:users high first where.id",
    ],
    [
      "it has narrowed",
      [
        'import { store } from "./store"',
        'export const users = store("users").where({ active: true })',
      ],
      "return users.first()",
      "db.read users.first read:users high first",
    ],
  ])("reads the end of a query another module holds, %s", async (_label, tables, body, effect) => {
    const files = {
      "store.ts": ['import knex from "knex"', "export const store = knex(config)"],
      "tables.ts": tables,
      ...running(['import { users } from "./tables"'], body),
    }
    expect((await read(files, "ts:src/tables.ts#users")).effects).toEqual([])
    expect((await read(files)).effects).toEqual([effect])
  })

  it.each<[string, Record<string, readonly string[]>]>([
    [
      "another package's of the same name",
      running(
        ['import knex from "knex"', 'import { open } from "other-db"', "const db = open()"],
        'await db("users").where({ id })',
        "await db.select()",
      ),
    ],
    ["a `db` in a file that reaches no Knex", running([], 'await input.db("users").select()')],
    [
      "a query handed over to be narrowed",
      running([TYPED], "const narrowed = (query: Knex.QueryBuilder) => query.where({ id })"),
    ],
    [
      "names that only mention Knex",
      running(
        [],
        'knexLogger.debug("connected")',
        'log(knexTables.join(","))',
        "return knexErrors.first()",
      ),
    ],
    [
      "calls that set a statement up and open no table",
      running(INSTANCE, "it.debug(true)", 'return it.on("query", log).timeout(10)'),
    ],
    [
      "a callee called for nothing a statement is built with",
      running(INSTANCE, 'return input.db("app").collection("users")'),
    ],
  ])("leaves %s alone", async (_label, files) => {
    expect(await read(files)).toEqual({ effects: [], declined: [] })
  })

  it("leaves a query a module holds to the functions that run it", async () => {
    const files = {
      "a.ts": [
        'import knex from "knex"',
        "const db = knex(config)",
        'const users = db("users")',
        "export const run = (id: string) => users.where({ id }).first()",
      ],
    }
    expect((await read(files, "ts:src/a.ts#users")).effects).toEqual([])
    expect((await read(files)).effects).toEqual([
      "db.read users.where read:users high first where.id",
    ])
  })
})
