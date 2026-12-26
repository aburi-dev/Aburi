import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { supabaseEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("supabase-effects-diff")

const purging = (chain: string) =>
  [
    'import type { SupabaseClient } from "@supabase/supabase-js"',
    "export async function purge(sb: SupabaseClient, team: string) {",
    `  await sb.from("sessions").delete()${chain}`,
    "}",
  ].join("\n")

describe("scan + diff — a query of a Supabase table", () => {
  it("reports a filter it loses as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [supabaseEffectsPlugin] },
      "src/purge.ts",
      purging('.eq("team", team).lt("at", 1)'),
      purging('.lt("at", 1)'),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "db.write", target: "sb.from.delete", clauses: ["lt"] }],
          },
        },
      },
    ])
  })
})
