import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { sqlEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("sql-effects")

interface Read {
  readonly effects: readonly string[]
  readonly declined: readonly string[]
}

/** What `run` of `src/a.ts` does, each effect by id, target, confidence and clauses. */
async function read(files: Record<string, readonly string[]>, file = "a.ts"): Promise<Read> {
  await workspace.writeSources(
    Object.fromEntries(Object.entries(files).map(([name, lines]) => [`src/${name}`, [...lines]])),
  )
  const scanned = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [sqlEffectsPlugin],
  })
  const id = `ts:src/${file}#run`
  return {
    effects: symbolById(scanned, id)
      .effects.filter((effect) => effect.propagated !== true)
      .map(({ id: effect, target, confidence, clauses = [] }) =>
        [effect, target, confidence, ...clauses].join(" "),
      ),
    declined: (scanned.ir.stats.declinedCalls ?? [])
      .filter((call) => call.symbolId === id)
      .map(({ target, reason }) => `${target} ${reason}`),
  }
}

const running = (header: readonly string[], ...body: string[]) => ({
  "a.ts": [...header, "export async function run(id: string, text: string) {", ...body, "}"],
})

const PG = ['import { Pool, type PoolClient } from "pg"', "const pool = new Pool()"]

describe("scan — a statement a driver is handed", () => {
  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "a pool's",
      PG,
      ['await pool.query("SELECT 1 FROM a WHERE id = $1", [id])'],
      ["db.read pool.query high select where"],
    ],
    [
      "a client's a pool lends",
      PG,
      [
        "const client = await pool.connect()",
        'await client.query("BEGIN")',
        `await client.query(\`UPDATE a SET b = 1 WHERE id = \${id}\`)`,
        'await client.query("COMMIT")',
      ],
      ["db.transaction client.query high begin", "db.write client.query high update where"],
    ],
    [
      "the object pg takes one in",
      PG,
      ['await pool.query({ text: "DELETE FROM a", values: [] })'],
      ["db.write pool.query high delete"],
    ],
    [
      "a template in such an object",
      PG,
      [`await pool.query({ text: \`DELETE FROM a WHERE id = \${id}\` })`],
      ["db.write pool.query high delete where"],
    ],
    [
      "one a `const` holds",
      [...PG, 'const FIND = "SELECT * FROM a"'],
      ["await pool.query(FIND)"],
      ["db.read pool.query high select"],
    ],
    [
      "one a tag builds for a driver",
      ['import SQL from "sql-template-strings"', ...PG],
      [`await pool.query(SQL\`DELETE FROM a WHERE id = \${id}\`)`],
      ["db.write pool.query high delete where"],
    ],
    [
      "a class taken off the module's default export",
      ['import pg from "pg"', "const { Pool } = pg", "const store = new Pool()"],
      ['await store.query("DELETE FROM a")'],
      ["db.write store.query high delete"],
    ],
    [
      "one a callback is handed, by its name",
      PG,
      ['pool.connect((err, client) => client.query("SELECT 1"))'],
      ["db.read client.query medium select"],
    ],
    [
      "a mysql2 connection's",
      ['import mysql from "mysql2/promise"'],
      [
        "const conn = await mysql.createConnection({})",
        'await conn.execute("SELECT 1 FROM a WHERE id = ?", [id])',
        "await conn.beginTransaction()",
      ],
      ["db.read conn.execute high select where", "db.transaction conn.beginTransaction high"],
    ],
    [
      "the object MySQL's drivers take one in",
      ['import mysql from "mysql"', "const it = mysql.createPool({})"],
      ['it.query({ sql: "DELETE FROM a", timeout: 1 })'],
      ["db.write it.query high delete"],
    ],
    [
      "a better-sqlite3 database's",
      ['import Database from "better-sqlite3"', 'const store = new Database("a.db")'],
      ['store.exec("CREATE TABLE a (id int)")', "store.transaction(() => {})()"],
      ["db.migration store.exec high create", "db.transaction store.transaction high"],
    ],
    [
      "an sqlite one's",
      ['import { open } from "sqlite"'],
      ['const store = await open({ filename: "a" })', 'await store.get("SELECT 1")'],
      ["db.read store.get high select"],
    ],
    [
      "a pg-pool one's, whose module is the class",
      ['import Pool from "pg-pool"', "const store = new Pool()"],
      ['await store.query("DELETE FROM a")'],
      ["db.write store.query high delete"],
    ],
    [
      "one of an object a method gives back, as an event emitter's do",
      [
        'import { Pool } from "pg"',
        'import Database from "better-sqlite3"',
        'const store = new Pool().on("error", console.error)',
        'const file = new Database("a.db").defaultSafeIntegers()',
      ],
      ['await store.query("DELETE FROM a")', 'file.exec("DELETE FROM b")'],
      ["db.write store.query high delete", "db.write file.exec high delete"],
    ],
    [
      "one of a connection whose failure is handled where it is opened",
      PG,
      ["const lent = await pool.connect().catch(giveUp)", 'await lent.query("DELETE FROM a")'],
      ["db.write lent.query high delete"],
    ],
    [
      "one whose connection a function of the file gives, by the function's name",
      ['import { Pool } from "pg"', "const getPool = () => make(Pool)"],
      [
        'await getPool().query("DELETE FROM a")',
        'await (await getPool()).query("DELETE FROM b")',
        "const it = getPool()",
        'await it.query("DELETE FROM c")',
      ],
      [
        "db.write getPool.query medium delete",
        "db.write <computed>.query medium delete",
        "db.write it.query medium delete",
      ],
    ],
  ])("reads %s", async (_label, header, body, effects) => {
    expect(await read(running(header, ...body))).toEqual({ effects, declined: [] })
  })

  it("reads one through the type of a parameter or a field", async () => {
    const { effects } = await read({
      "a.ts": [
        'import type { Pool, PoolClient } from "pg"',
        "export async function run(own: PoolClient) {",
        '  await own.query("DELETE FROM a")',
        "}",
      ],
    })
    expect(effects).toEqual(["db.write own.query high delete"])
  })

  it.each<[string, readonly string[], string]>([
    [
      "the pool it exports",
      [...PG.slice(0, 1), "export const pool = new Pool()"],
      "db.write pool.query high delete",
    ],
    [
      "one of its own that goes by the name",
      [...PG, "export const pool = { query: (text: string) => new Pool().query(text) }"],
      "db.write pool.query medium delete",
    ],
  ])("reads one through another module, by %s", async (_label, db, effect) => {
    const { effects } = await read({
      "db.ts": db,
      "a.ts": [
        'import { pool } from "./db"',
        'export const run = () => pool.query("DELETE FROM a")',
      ],
    })
    expect(effects).toEqual([effect])
  })

  it("reads a function of the workspace's around a driver's by its name", async () => {
    const { effects } = await read({
      "db.ts": [...PG, "export const query = (text: string) => pool.query(text)"],
      "a.ts": [
        'import { query } from "./db"',
        'export const run = () => query("DELETE FROM a WHERE id = 1")',
      ],
    })
    expect(effects).toEqual(["db.write query medium delete where"])
  })

  it.each<[string, readonly string[]]>([
    ["bound to its pool", [...PG, "export const query = pool.query.bind(pool)"]],
    [
      "promisified",
      [
        'import mysql from "mysql"',
        'import util from "node:util"',
        "const pool = mysql.createPool({})",
        "export const query = util.promisify(pool.query).bind(pool)",
      ],
    ],
  ])("reads a driver's own function by its name, %s", async (_label, db) => {
    const run = 'export const run = () => query("DELETE FROM a")'
    const effects = ["db.write query medium delete"]
    expect(await read({ "db.ts": db, "a.ts": ['import { query } from "./db"', run] })).toEqual({
      effects,
      declined: [],
    })
    expect(await read({ "a.ts": [...db, run] })).toEqual({ effects, declined: [] })
  })

  it("reads a connection a namespace of the workspace's lends by its own name", async () => {
    const { effects } = await read({
      "db.ts": [...PG, "export const getClient = () => pool.connect()"],
      "a.ts": [
        'import * as db from "./db"',
        "export async function run() {",
        "  const client = await db.getClient()",
        '  await client.query("DELETE FROM a")',
        "}",
      ],
    })
    expect(effects).toEqual(["db.write client.query medium delete"])
  })

  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "a text the call does not spell",
      PG,
      ["await pool.query(text)"],
      ["pool.query effects-plugin:sql:statement"],
    ],
    [
      "two statements in one text",
      PG,
      ['await pool.query("DELETE FROM a; DELETE FROM b")'],
      ["pool.query effects-plugin:sql:statement"],
    ],
    ["one a name alone says is a driver's", PG, ["other.pool.query(text)"], []],
    ["the end of a transaction", PG, ['await pool.query("ROLLBACK")'], []],
    [
      "a method of something else under a driver's name",
      ['import { Pool } from "pg"', "const pool = new Map()"],
      ['pool.get("select 1")'],
      [],
    ],
    [
      "another package's client in a file that imports a driver",
      ['import { Pool } from "pg"', 'import { drizzle } from "drizzle-orm/node-postgres"'],
      ["const client = drizzle(new Pool())", 'await client.query("select 1")'],
      [],
    ],
    ["a file that reaches no driver", [], ['db.query("DELETE FROM a")'], []],
    [
      "a function named for the statement it builds or prints",
      [...PG, "const logSql = (text) => {}", "const buildQuery = (text) => text"],
      ['logSql("DELETE FROM a")', 'return buildQuery("DELETE FROM a")'],
      [],
    ],
    [
      "another package's object a field holds under a driver's name",
      [
        'import { Pool } from "pg"',
        'import { createCache } from "cache-kit"',
        "class Store {",
        "  private db = createCache()",
        '  read() { return this.db.get("select 1") }',
        "}",
      ],
      ["return new Store().read()"],
      [],
    ],
    [
      "a method of what a tag builds, handed another part of the statement",
      ['import SQL from "sql-template-strings"', ...PG],
      [
        'await pool.query(SQL`INSERT INTO a (x) `.append("VALUES (1)"))',
        'await pool.query(SQL`DELETE FROM a`.setName("select user"))',
      ],
      ["pool.query effects-plugin:sql:statement", "pool.query effects-plugin:sql:statement"],
    ],
  ])("names no effect for %s", async (_label, header, body, declined) => {
    expect(await read(running(header, ...body))).toEqual({ effects: [], declined })
  })
})

describe("scan — a prepared statement", () => {
  const SQLITE = ['import Database from "better-sqlite3"', 'const store = new Database("a.db")']

  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "in place",
      SQLITE,
      ['store.prepare("SELECT * FROM a").all()'],
      ["db.read store.prepare.all high select"],
    ],
    [
      "past a setting",
      SQLITE,
      ['store.prepare("SELECT * FROM a WHERE id = ?").pluck().get(id)'],
      ["db.read store.prepare.pluck.get high select where"],
    ],
    [
      "from the `const` that holds it",
      [...SQLITE, 'const insert = store.prepare("INSERT INTO a VALUES (?)")'],
      ["insert.run(id)"],
      ["db.write insert.run high insert"],
    ],
  ])("is run by what it was prepared from, %s", async (_label, header, body, effects) => {
    expect(await read(running(header, ...body))).toEqual({ effects, declined: [] })
  })

  it("is read off a field, and off the module that holds it", async () => {
    const { effects } = await read({
      "store.ts": [
        'import { DatabaseSync } from "node:sqlite"',
        'const store = new DatabaseSync("a.db")',
        'export const find = store.prepare("SELECT 1 FROM a WHERE id = ?")',
      ],
      "a.ts": ['import { find } from "./store"', "export const run = (id) => find.get(id)"],
    })
    expect(effects).toEqual(["db.read find.get high select where"])
  })

  it("is read where the module prepares it from a database it imports", async () => {
    const { effects } = await read({
      "store.ts": ['import Database from "better-sqlite3"', 'export const it = new Database("a")'],
      "a.ts": [
        'import { it } from "./store"',
        'const remove = it.prepare("DELETE FROM a")',
        "export const run = () => remove.run()",
      ],
    })
    expect(effects).toEqual(["db.write remove.run high delete"])
  })

  it("is declined where nothing says what it was prepared from", async () => {
    const { effects, declined } = await read({
      "a.ts": [
        'import type { StatementSync } from "node:sqlite"',
        "export const run = (statement: StatementSync) => statement.run()",
      ],
    })
    expect(effects).toEqual([])
    expect(declined).toEqual(["statement.run effects-plugin:sql:statement"])
  })
})

describe("scan — a tag that sends its template", () => {
  const TAG = ['import postgres from "postgres"', "const q = postgres(process.env.URL)"]

  it.each<[string, readonly string[], readonly string[], readonly string[], readonly string[]]>([
    [
      "postgres's",
      TAG,
      [`await q\`SELECT * FROM a WHERE id = \${id}\``],
      ["db.read q high select where"],
      [],
    ],
    [
      "one with a fragment in it, once",
      TAG,
      [`return q\`DELETE FROM a \${id ? q\`WHERE id = \${id}\` : q\`\`}\``],
      ["db.write q high * delete"],
      [],
    ],
    [
      "Neon's",
      ['import { neon } from "@neondatabase/serverless"', 'const q = neon("x")'],
      ["await q`SELECT 1`", 'await q.query("DELETE FROM a")', "await q.transaction([])"],
      [
        "db.read q high select",
        "db.write q.query high delete",
        "db.transaction q.transaction high",
      ],
      [],
    ],
    [
      "a transaction's, by its name",
      TAG,
      ["await q.begin(async (tx) => { await tx`DELETE FROM a` })"],
      ["db.transaction q.begin high", "db.write tx medium delete"],
      [],
    ],
    [
      "a raw text handed to it",
      TAG,
      ['await q.unsafe("DELETE FROM a")'],
      ["db.write q.unsafe high delete"],
      [],
    ],
    [
      "one whose keyword reads or writes",
      TAG,
      ["await q`WITH x AS (DELETE FROM a) SELECT 1`"],
      [],
      ["q effects-plugin:sql:statement"],
    ],
    ["a helper that spells names", TAG, ['q(text, "name")'], [], []],
    [
      "a helper handed a row whose column is named `text`",
      TAG,
      [`await q\`insert into a \${q({ text: "update the docs" })}\``],
      ["db.write q high * insert"],
      [],
    ],
    [
      "a connection's it reserves, and not the call that reserves it",
      TAG,
      [
        "const lease = await q.reserve()",
        "await lease`DELETE FROM a`",
        'await lease.unsafe("DELETE FROM b")',
      ],
      ["db.write lease high delete", "db.write lease.unsafe high delete"],
      [],
    ],
    [
      "one that is sent by what is called on it, or with others",
      TAG,
      ["await q.unsafe(text).simple()", "await Promise.all([q.unsafe(text)])"],
      [],
      ["q.unsafe effects-plugin:sql:statement", "q.unsafe effects-plugin:sql:statement"],
    ],
    ["one held for another statement", TAG, ["return q.unsafe(text)"], [], []],
    [
      "another package's under the same name",
      ['import { Pool } from "pg"', 'import { createSqlTag } from "slonik"'],
      ["const sql = createSqlTag({})", "return sql`DELETE FROM a`"],
      [],
      [],
    ],
  ])("reads %s", async (_label, header, body, effects, declined) => {
    expect(await read(running(header, ...body))).toEqual({ effects, declined })
  })
})
