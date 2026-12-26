import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, type EditDiff } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { kyselyEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("kysely-effects-diff")

const SYNC = "ts:src/sync.ts#sync"

function sync(statement: string): string {
  return [
    'import { type Kysely, sql } from "kysely"',
    "",
    "export async function sync(db: Kysely<Database>) {",
    `  await ${statement}.execute()`,
    "}",
    "",
  ].join("\n")
}

function diffOf(before: string, after: string): Promise<EditDiff> {
  return diffOfEditWith(
    workspace,
    { languages: [langTypescriptPlugin], effects: [kyselyEffectsPlugin] },
    "src/sync.ts",
    sync(before),
    sync(after),
  )
}

describe("scan + diff — a Kysely statement's table", () => {
  it("reports an edit to the table alone as no effect added or removed", async () => {
    const { diff } = await diffOf('db.deleteFrom("person")', 'db.deleteFrom("pet")')
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: SYNC },
        delta: {
          logicChanged: false,
          syntaxChanged: true,
          effects: { added: [], removed: [], modified: [] },
        },
      },
    ])
  })

  it("reports a statement built with another verb as an effect added and one removed", async () => {
    const { diff } = await diffOf(
      'db.deleteFrom("person")',
      'db.updateTable("person").set({ a: 1 })',
    )
    expect(diff.symbols).toMatchObject([
      {
        delta: {
          effects: {
            added: [{ id: "db.write", target: "db.updateTable" }],
            removed: [{ id: "db.write", target: "db.deleteFrom" }],
          },
        },
      },
    ])
  })

  it.each<[string, before: string, after: string, was: string[], now: string[] | undefined]>([
    [
      "a delete that loses its condition",
      'db.deleteFrom("person").where("id", "=", id)',
      'db.deleteFrom("person")',
      ["where"],
      undefined,
    ],
    [
      "a delete that loses one of its two conditions",
      'db.deleteFrom("person").where("id", "=", id).where("org", "=", org)',
      'db.deleteFrom("person").where("id", "=", id)',
      ["where", "where"],
      ["where"],
    ],
    [
      "a read of named columns that reads them all",
      'db.selectFrom("person").select(["id"]).limit(1)',
      'db.selectFrom("person").selectAll().limit(1)',
      ["limit", "select"],
      ["limit", "selectAll"],
    ],
    [
      "a merge that deletes whatever it matches",
      'db.mergeInto("person").using("pet", "pet.owner", "person.id").whenMatchedAnd("person.id", "=", id).thenDelete()',
      'db.mergeInto("person").using("pet", "pet.owner", "person.id").whenMatched().thenDelete()',
      ["thenDelete", "using", "whenMatchedAnd"],
      ["thenDelete", "using", "whenMatched"],
    ],
    [
      "a merge that deletes where it did nothing",
      'db.mergeInto("person").using("pet", "pet.owner", "person.id").whenMatched().thenDoNothing()',
      'db.mergeInto("person").using("pet", "pet.owner", "person.id").whenMatched().thenDelete()',
      ["thenDoNothing", "using", "whenMatched"],
      ["thenDelete", "using", "whenMatched"],
    ],
    [
      "a raw statement that loses its condition",
      `sql\`delete from person where id = \${id}\``,
      "sql`delete from person`",
      ["delete", "where"],
      ["delete"],
    ],
  ])("reports %s as a change of its effect", async (_label, before, after, was, now) => {
    const { base, head, diff } = await diffOf(before, after)
    const clausesOf = ({ ir }: EditDiff["base"]) =>
      ir.symbols.flatMap(({ effects }) => effects.map(({ clauses }) => clauses))
    expect([clausesOf(base), clausesOf(head)]).toEqual([[was], [now]])
    expect(diff.symbols).toMatchObject([
      {
        delta: { logicChanged: true, effects: { added: [], removed: [], modified: [{}] } },
      },
    ])
  })
})
