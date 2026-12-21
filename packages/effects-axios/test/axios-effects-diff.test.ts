import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, type EditDiff } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { axiosEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("axios-effects-diff")

function sync(request: string): string {
  return [
    'import axios from "axios"',
    "",
    "const carrier = axios.create()",
    "",
    "export async function sync() {",
    `  await ${request}`,
    "}",
    "",
  ].join("\n")
}

function diffOf(before: string, after: string): Promise<EditDiff> {
  return diffOfEditWith(
    workspace,
    { languages: [langTypescriptPlugin], effects: [axiosEffectsPlugin] },
    "src/sync.ts",
    sync(before),
    sync(after),
  )
}

describe("scan + diff — an axios request", () => {
  it("reports an edit to the URL alone as a logic change, the effect modified", async () => {
    const { diff } = await diffOf('carrier.get("/orders")', 'carrier.get("/invoices")')
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: "ts:src/sync.ts#sync" },
        delta: {
          logicChanged: true,
          syntaxChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ target: "carrier.get", request: { method: "GET", path: "/invoices" } }],
          },
        },
      },
    ])
  })

  it("reports a request sent with another method as an effect added and one removed", async () => {
    const { diff } = await diffOf('carrier.get("/orders")', 'carrier.delete("/orders")')
    expect(diff.symbols).toMatchObject([
      {
        delta: {
          effects: {
            added: [{ id: "network.http", target: "carrier.delete" }],
            removed: [{ id: "network.http", target: "carrier.get" }],
          },
        },
      },
    ])
  })
})
