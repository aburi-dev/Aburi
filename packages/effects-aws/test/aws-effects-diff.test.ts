import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { awsEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("aws-effects-diff")

const saving = (command: string) =>
  [
    'import { DeleteCommand, PutCommand } from "@aws-sdk/lib-dynamodb"',
    'import { client } from "./client"',
    "export async function save(id: string) {",
    `  await client.send(new ${command})`,
    "}",
  ].join("\n")

describe("scan + diff — a command of the AWS SDK's", () => {
  it.each<[string, string, string, readonly string[]]>([
    [
      "a condition it loses",
      'PutCommand({ TableName: "t", Item: { id }, ConditionExpression: "attribute_not_exists(id)" })',
      'PutCommand({ TableName: "t", Item: { id } })',
      ["Item.id", "Put", "TableName"],
    ],
    [
      "the operation it asks for",
      'PutCommand({ TableName: "t" })',
      'DeleteCommand({ TableName: "t" })',
      ["Delete", "TableName"],
    ],
  ])("reports %s as a logic change", async (_label, base, head, clauses) => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [awsEffectsPlugin] },
      "src/save.ts",
      saving(base),
      saving(head),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "db.write", target: "client.send", clauses }],
          },
        },
      },
    ])
  })
})
