import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type { CallCandidate, ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyKyselyCall } from "../src/index"

const KYSELY = importEdge({ source: "kysely", symbols: ["Kysely", "sql"] })

function classify(
  target: string,
  args: readonly (string | null)[],
  overrides: Partial<CallCandidate> = {},
  imports: ImportEdge[] = [KYSELY],
) {
  const call = makeCall({
    target,
    argumentCount: args.length,
    literalArgs: [...args],
    ...overrides,
  })
  return classifyKyselyCall(call, makeCtx({ imports }))
}

const SCHEMA_CHANGES = [
  "createTable",
  "createIndex",
  "createSchema",
  "createType",
  "createView",
  "alterTable",
  "alterType",
  "dropTable",
  "dropIndex",
  "dropSchema",
  "dropType",
  "dropView",
]

describe("classifyKyselyCall — the methods", () => {
  it.each<[string, (string | null)[], string, string]>([
    ["db.selectFrom", ["person"], "db.read", "read:person"],
    ["db.selectNoFrom", [null], "db.read", "read:*"],
    ["db.insertInto", ["person as p"], "db.write", "write:person"],
    ["db.replaceInto", ["person"], "db.write", "write:person"],
    ["db.updateTable", ["person"], "db.write", "write:person"],
    ["db.deleteFrom", ["pet"], "db.write", "write:pet"],
    ["db.mergeInto", ["pet as target"], "db.write", "write:pet"],
    ["db.transaction", [], "db.transaction", "tx"],
    ["db.startTransaction", [], "db.transaction", "tx"],
    ...SCHEMA_CHANGES.map((verb): [string, (string | null)[], string, string] => [
      `db.schema.${verb}`,
      ["audit"],
      "db.migration",
      "migration:audit",
    ]),
    ["db.schema.refreshMaterializedView", ["totals"], "db.write", "write:totals"],
    ["migrator.migrateToLatest", [], "db.migration", "migration:*"],
    ["migrator.migrateToLatest", [null], "db.migration", "migration:*"],
    ["migrator.migrateUp", [], "db.migration", "migration:*"],
    ["migrator.migrateUp", [null], "db.migration", "migration:*"],
    ["migrator.migrateDown", [], "db.migration", "migration:*"],
    ["migrator.migrateDown", [null], "db.migration", "migration:*"],
    ["migrator.migrateTo", ["001_person"], "db.migration", "migration:*"],
    ["migrator.migrateTo", ["001_person", null], "db.migration", "migration:*"],
  ])("classifies %s with %j at high", (target, args, effectId, derivedBy) => {
    expect(classify(target, args)).toEqual({
      effectId,
      confidence: "high",
      derivedBy: `effects-plugin:kysely:${derivedBy}`,
      clauses: [],
    })
  })

  it.each<[string, (string | null)[]]>([
    ["db.selectFrom", ["person", null]],
    ["migrator.migrateToLatest", [null, null]],
    ["migrator.migrateTo", ["001_person", null, null]],
  ])("classifies %s with more arguments than it takes at medium", (target, args) => {
    expect(classify(target, args)).toMatchObject({ confidence: "medium" })
  })

  it.each<[string, string, (string | null)[]]>([
    ["a statement with no table", "db.selectFrom", []],
    ["a transaction handed a callback", "db.transaction", [null]],
    ["a run to a migration it does not name", "migrator.migrateTo", []],
    ["a schema change called on the client", "db.createTable", ["audit"]],
    ["a method Kysely's client does not have", "db.query", ["select 1"]],
  ])("leaves %s alone", (_case, target, args) => {
    expect(classify(target, args)).toBeNull()
  })

  it("places a migrator by a type Kysely's migration module exports", () => {
    const migration = importEdge({ source: "kysely/migration", symbols: ["Migrator"] })
    expect(
      classify("runner.migrateToLatest", [], { receiverType: "Migrator" }, [migration]),
    ).toMatchObject({ effectId: "db.migration", confidence: "high" })
  })
})

describe("classifyKyselyCall — raw SQL", () => {
  it("reads a statement the tag runs in place", () => {
    expect(classify("sql", ["delete from person"], { chainedCalls: ["execute"] })).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:kysely:write:*",
      clauses: ["delete"],
    })
  })

  it("leaves another package's tag alone, in a file that imports Kysely too", () => {
    const postgres = importEdge({ source: "postgres", symbols: ["sql"] })
    const kysely = importEdge({ source: "kysely", symbols: ["Kysely"] })
    expect(
      classify("sql", ["delete from person"], { chainedCalls: ["execute"] }, [kysely, postgres]),
    ).toBeNull()
  })

  it.each<[string, string, Partial<CallCandidate>]>([
    ["holding the tag's statement", "later.execute", { receiverCall: { target: "sql", line: 1 } }],
    [
      "compiling the statement `sql.raw` built and typed",
      "later.compile",
      { receiverCall: { target: "sql.raw.$castTo", line: 1 } },
    ],
    ["declared a `RawBuilder`", "later.execute", { receiverType: "RawBuilder" }],
  ])("declines a run off a const %s", (_case, target, overrides) => {
    const imports = [importEdge({ source: "kysely", symbols: ["sql", "RawBuilder"] })]
    expect(classify(target, [null], { localHead: true, ...overrides }, imports)).toEqual({
      declined: "effects-plugin:kysely:raw-sql",
    })
  })

  it("leaves a run off a const holding a query builder to the call that opened it", () => {
    expect(
      classify("query.execute", [], {
        localHead: true,
        receiverCall: { target: "db.selectFrom", line: 1 },
      }),
    ).toBeNull()
  })
})
