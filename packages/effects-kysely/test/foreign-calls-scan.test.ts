import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { kyselyEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("kysely-foreign-calls")

async function scanOf(source: string) {
  await workspace.writeSource("src/store.ts", 'import "kysely"\nexport const store = new Map()\n')
  await workspace.writeSource("src/a.ts", source)
  const result = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [kyselyEffectsPlugin],
  })
  const symbol = symbolNamed(result, "run")
  return { effects: symbol.effects, calls: symbol.calls.map((call) => call.target), result }
}

describe("scan — calls Kysely's plugin leaves alone", () => {
  it.each([
    [
      "a builder method in a file that reaches no Kysely module",
      'export async function run(db: Db) {\n  await db.selectFrom("person").execute()\n}\n',
      "db.selectFrom",
    ],
    [
      "a root verb with no table",
      'import type { Kysely } from "kysely"\nexport async function run(db: Kysely<D>) {\n  await db.selectFrom()\n}\n',
      "db.selectFrom",
    ],
    [
      "a transaction handed a callback, as Drizzle's, Knex's and TypeORM's are",
      'import type { Kysely } from "kysely"\nexport async function run(db: Kysely<D>) {\n  await db.transaction(async (tx) => tx)\n}\n',
      "db.transaction",
    ],
    [
      "a name a module that uses Kysely exports, which neither its name nor its value places",
      'import { store } from "./store"\nexport async function run() {\n  await store.selectFrom("person").execute()\n}\n',
      "store.selectFrom",
    ],
    [
      "a builder inside a CTE, in a file that only reaches Kysely",
      'import { store } from "./store"\nexport async function run() {\n  await store.with("x", (qb) => qb.selectFrom("person"))\n}\n',
      "qb.selectFrom",
    ],
    [
      "a tag of the file's own, run in place",
      'import postgres from "postgres"\nimport "kysely"\nconst sql = postgres()\nexport async function run() {\n  await sql`delete from person`.execute()\n}\n',
      "sql",
    ],
    [
      "a tag a scope inside the module declares",
      'import { sql } from "kysely"\nexport async function run(sql: Tag) {\n  await sql`delete from person`.execute(db)\n}\n',
      "sql",
    ],
    [
      "a fragment the tag builds for a query",
      'import { sql } from "kysely"\nexport function run(db: Db) {\n  return db.where(sql`lower(name)`, "=", "a")\n}\n',
      "sql",
    ],
    [
      "a compiled query run whole, counted where it is built",
      'import type { Kysely } from "kysely"\nexport async function run(db: Kysely<D>, query: Q) {\n  await db.executeQuery(query)\n}\n',
      "db.executeQuery",
    ],
  ])("keeps %s in calls[]", async (_label, source, target) => {
    const { effects, calls, result } = await scanOf(source)
    expect(effects).toEqual([])
    expect(calls).toContain(target)
    expect(result.ir.stats.declinedCalls ?? []).toEqual([])
  })
})
