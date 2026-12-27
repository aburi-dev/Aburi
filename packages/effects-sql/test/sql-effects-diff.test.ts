import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { sqlEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("sql-effects-diff")

const purging = (statement: string) =>
  [
    'import { Pool } from "pg"',
    "const pool = new Pool()",
    "export async function purge(userId: string) {",
    `  await pool.query(${statement}, [userId])`,
    "}",
  ].join("\n")

describe("scan + diff — a statement a driver is handed", () => {
  it("reports a condition it loses as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [sqlEffectsPlugin] },
      "src/purge.ts",
      purging('"DELETE FROM sessions WHERE user_id = $1"'),
      purging('"DELETE FROM sessions"'),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "db.write", target: "pool.query", clauses: ["delete"] }],
          },
        },
      },
    ])
  })
})
