import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { mongodbEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("mongodb-effects-diff")

const purging = (filter: string) =>
  [
    'import type { Db } from "mongodb"',
    "export async function purge(store: Db, team: string, user: string) {",
    `  await store.collection("sessions").deleteMany(${filter})`,
    "}",
  ].join("\n")

describe("scan + diff — a query of the MongoDB driver's", () => {
  it("reports a condition it loses as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [mongodbEffectsPlugin] },
      "src/purge.ts",
      purging("{ team, user }"),
      purging("{ team }"),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [
              { id: "db.write", target: "store.collection.deleteMany", clauses: ["filter.team"] },
            ],
          },
        },
      },
    ])
  })
})
