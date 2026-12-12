import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, type EditDiff } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { kyselyEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("kysely-effects-diff")

const SYNC = "ts:src/sync.ts#sync"

function sync(statement: string): string {
  return [
    'import type { Kysely } from "kysely"',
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
})
