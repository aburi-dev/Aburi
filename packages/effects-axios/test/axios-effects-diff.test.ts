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

  it("reports an edit to the method a config names as a logic change, the effect modified", async () => {
    const { diff } = await diffOf(
      'axios.request({ method: "get", url: "/orders" })',
      'axios.request({ method: "post", url: "/orders" })',
    )
    expect(diff.symbols).toMatchObject([
      {
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ target: "axios.request", request: { method: "POST", path: "/orders" } }],
          },
        },
      },
    ])
  })

  it.each([
    [
      "the URL of a request to a host outside the workspace",
      'carrier.post("https://api.stripe.com/v1/charges")',
      'carrier.post("https://api.stripe.com/v1/refunds")',
    ],
    ["the query of a request", 'carrier.get("/orders?x=1")', 'carrier.get("/orders?x=2")'],
    [
      "a name inside a substitution of the URL",
      `carrier.get(\`/api/invoices/\${id}\`)`,
      `carrier.get(\`/api/invoices/\${invoiceId}\`)`,
    ],
    [
      "the method of a request to a URL the source does not spell",
      'axios.request({ method: "get", url })',
      'axios.request({ method: "post", url })',
    ],
  ])("reports an edit to %s as a syntax change alone", async (_, before, after) => {
    const { diff } = await diffOf(before, after)
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: "ts:src/sync.ts#sync" },
        delta: {
          logicChanged: false,
          syntaxChanged: true,
          effects: { added: [], removed: [], modified: [] },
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
