import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith, type EditDiff } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("fetch-effects-diff")

const SYNC = "ts:src/sync.ts#sync"

function sync(...requests: string[]): string {
  return [
    "export async function sync() {",
    ...requests.map((request) => `  await ${request}`),
    "}",
    "",
  ].join("\n")
}

function diffOfSources(before: string, after: string): Promise<EditDiff> {
  return diffOfEditWith(
    workspace,
    { languages: [langTypescriptPlugin], effects: [fetchEffectsPlugin] },
    "src/sync.ts",
    before,
    after,
  )
}

function diffOf(before: string, after: string): Promise<EditDiff> {
  return diffOfSources(sync(before), sync(after))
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

  it.each([
    [
      "the URL of a request to a host outside the workspace",
      'fetch("https://api.stripe.com/v1/charges")',
      'fetch("https://api.stripe.com/v1/refunds")',
    ],
    ["the query of a request", 'fetch("/orders?x=1")', 'fetch("/orders?x=2")'],
    [
      "a name inside a substitution of the URL",
      `fetch(\`/api/invoices/\${id}\`)`,
      `fetch(\`/api/invoices/\${invoiceId}\`)`,
    ],
    [
      "the method of a request to a URL the source does not spell",
      'fetch(url, { method: "POST" })',
      'fetch(url, { method: "DELETE" })',
    ],
  ])("reports an edit to %s as a syntax change alone", async (_, before, after) => {
    const { diff } = await diffOf(before, after)
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: SYNC },
        delta: {
          logicChanged: false,
          syntaxChanged: true,
          effects: { added: [], removed: [], modified: [] },
        },
      },
    ])
  })

  it("reports two requests that traded places as a logic change that names the reorder", async () => {
    const a = 'fetch("/a", { method: "POST" })'
    const b = 'fetch("/b", { method: "POST" })'
    const { diff } = await diffOfSources(sync(a, b), sync(b, a))
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        after: { id: SYNC },
        delta: {
          logicChanged: true,
          effectsReordered: true,
          effects: { added: [], removed: [], modified: [] },
        },
      },
    ])
  })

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
