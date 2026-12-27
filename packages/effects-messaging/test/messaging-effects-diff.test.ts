import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { messagingEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("messaging-effects-diff")

const consuming = (options: string) =>
  [
    'import type { Channel } from "amqplib"',
    "export async function take(channel: Channel, handle: Handle) {",
    `  await channel.consume("jobs", handle${options})`,
    "}",
  ].join("\n")

describe("scan + diff — a channel's call", () => {
  it("reports messages it no longer acknowledges as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [messagingEffectsPlugin] },
      "src/take.ts",
      consuming(""),
      consuming(", { noAck: true }"),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "queue.consume", target: "channel.consume", clauses: ["noAck"] }],
          },
        },
      },
    ])
  })
})
