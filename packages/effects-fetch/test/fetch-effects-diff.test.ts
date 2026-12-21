import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, type EditDiff } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("fetch-effects-diff")

const SYNC = "ts:src/sync.ts#sync"

function sync(request: string): string {
  return ["export async function sync() {", `  await ${request}`, "}", ""].join("\n")
}

function diffOf(before: string, after: string): Promise<EditDiff> {
  return diffOfEditWith(
    workspace,
    { languages: [langTypescriptPlugin], effects: [fetchEffectsPlugin] },
    "src/sync.ts",
    sync(before),
    sync(after),
  )
}

describe("scan + diff — a request's method and URL", () => {
  it.each([
    [
      "the method alone",
      'fetch("/orders")',
      'fetch("/orders", { method: "POST" })',
      "POST",
      "/orders",
    ],
    ["the URL alone", 'fetch("/orders")', 'fetch("/invoices")', "GET", "/invoices"],
    [
      "the method of a request to a path the source builds",
      `fetch(\`/api/invoices/\${id}\`, { method: "POST" })`,
      `fetch(\`/api/invoices/\${id}\`, { method: "DELETE" })`,
      "DELETE",
      "/api/invoices/*",
    ],
  ])(
    "reports an edit to %s as a logic change, the effect modified",
    async (_, before, after, method, path) => {
      const { diff } = await diffOf(before, after)
      expect(diff.symbols).toMatchObject([
        {
          status: "changed",
          after: { id: SYNC },
          delta: {
            logicChanged: true,
            syntaxChanged: true,
            effects: {
              added: [],
              removed: [],
              modified: [{ id: "network.http", target: "fetch", request: { method, path } }],
            },
          },
        },
      ])
    },
  )

  it("reports a request sent through another client as an effect added and one removed", async () => {
    const { diff } = await diffOf('fetch("/orders")', 'globalThis.fetch("/orders")')
    expect(diff.symbols).toMatchObject([
      {
        delta: {
          effects: {
            added: [{ id: "network.http", target: "globalThis.fetch" }],
            removed: [{ id: "network.http", target: "fetch" }],
          },
        },
      },
    ])
  })
})
