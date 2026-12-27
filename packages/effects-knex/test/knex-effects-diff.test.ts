import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { knexEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("knex-effects-diff")

const renaming = (statement: string) =>
  [
    'import type { Knex } from "knex"',
    "export async function rename(store: Knex, team: string, id: string, name: string) {",
    `  await store("users")${statement}`,
    "}",
  ].join("\n")

describe("scan + diff — a statement built with Knex", () => {
  it.each([
    [
      "a condition it loses",
      ".where({ id, team }).update({ name })",
      ".where({ id }).update({ name })",
      ["update.name", "where.id"],
    ],
    [
      "a column it goes on to write",
      ".where({ id }).update({ name })",
      ".where({ id }).update({ name, role: team })",
      ["update.name", "update.role", "where.id"],
    ],
  ])("reports %s as a logic change", async (_label, before, after, clauses) => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [knexEffectsPlugin] },
      "src/rename.ts",
      renaming(before),
      renaming(after),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "db.write", target: "store", clauses }],
          },
        },
      },
    ])
  })
})
