import { delta, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { idsOf, symbolOf, walkOf } from "./fixtures/ctx"
import { changedSymbols, diffOfEdit, scanWithoutWarnings } from "./fixtures/scan"

const DEFAULT = "ts:src/a.ts#<default>"

const worker = (guard = "") =>
  [
    'import { route } from "./route"',
    "",
    "export default {",
    "  async fetch(request: Request): Promise<Response> {",
    guard,
    "    return route(request)",
    "  },",
    "  scheduled() {",
    "    sweep()",
    "  },",
    "}",
    "",
  ].join("\n")

const GUARD = [
  '    if (request.method !== "GET") {',
  '      return new Response("Method Not Allowed", { status: 405 })',
  "    }",
].join("\n")

describe("a default export written as an object", () => {
  it("is a const named for the default export, with no signature and no members", async () => {
    const source = worker(GUARD)

    expect(await idsOf(source)).toEqual([DEFAULT])
    expect(await symbolOf(source, DEFAULT)).toMatchObject({
      kind: "const",
      visibility: "public",
      signature: null,
      derivedBy: ["export-default"],
      source: { startLine: 3, endLine: 13 },
    })
  })

  it.each([
    ["written bare", (object: string) => `export default ${object}`],
    ["behind `satisfies`", (object: string) => `export default ${object} satisfies Handler`],
    ["behind `as` and parentheses", (object: string) => `export default (${object} as Handler)`],
  ])("walks its functions whole, %s", async (_label, written) => {
    const source = written("{ fetch(r: R) { if (!r.ok) throw new Failure(); return route(r) } }")
    const walk = await walkOf(source, DEFAULT)

    expect(walk.calls.map((call) => call.target)).toEqual(["Failure", "route"])
    expect(walk.rules.map((rule) => rule.type)).toEqual(["guard", "throw"])
  })

  it("is a const for an object of data alone", async () => {
    const source = 'export default { name: "worker", retries: 3 }\n'

    expect(await symbolOf(source, DEFAULT)).toMatchObject({ kind: "const", signature: null })
    expect((await walkOf(source, DEFAULT)).calls).toEqual([])
  })
})

describe("scan — a default export written as an object", () => {
  const workspace = useScratchWorkspace("default-object")

  it("resolves the calls its functions make into the modules it imports", async () => {
    await workspace.writeSource(
      "src/route.ts",
      "export function route(request: Request): Response {\n  return new Response(request.url)\n}\n",
    )
    await workspace.writeSource("src/a.ts", worker())

    const ir = await scanWithoutWarnings(workspace.root)

    expect(
      ir.symbols.find((s) => s.id === DEFAULT)?.calls.map((call) => [call.target, call.resolved]),
    ).toEqual([
      ["route", "ts:src/route.ts#route"],
      ["sweep", null],
    ])
  })

  it.each([
    [
      "a guard added to one of its functions",
      worker(),
      worker(GUARD),
      { logicChanged: true, syntaxChanged: true },
    ],
    [
      "a value it holds",
      'export default { name: "worker" }\n',
      'export default { name: "cron" }\n',
      { syntaxChanged: true },
    ],
  ])("reports %s as a change of the default export", async (_label, before, after, axes) => {
    const diff = await diffOfEdit(workspace, "src/a.ts", before, after)

    expect(diff.summary).toMatchObject({ added: 0, removed: 0, changed: 1 })
    expect(changedSymbols(diff)).toMatchObject([{ name: "<default>", ...delta(axes) }])
  })
})
