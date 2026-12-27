import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { sequelizeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("sequelize-effects-diff")

const renaming = (handed: string) =>
  [
    'import type { ModelStatic } from "sequelize"',
    "export async function rename(users: ModelStatic<User>, team: string, id: string, name: string) {",
    `  await users.update(${handed})`,
    "}",
  ].join("\n")

describe("scan + diff — a model's call", () => {
  it.each([
    [
      "a condition it loses",
      "{ name }, { where: { id, team } }",
      "{ name }, { where: { id } }",
      ["values.name", "where.id"],
    ],
    [
      "a column it goes on to write",
      "{ name }, { where: { id } }",
      "{ name, role: team }, { where: { id } }",
      ["values.name", "values.role", "where.id"],
    ],
  ])("reports %s as a logic change", async (_label, before, after, clauses) => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [sequelizeEffectsPlugin] },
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
            modified: [{ id: "db.write", target: "users.update", clauses }],
          },
        },
      },
    ])
  })
})
