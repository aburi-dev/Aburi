import { describe, expect, it } from "vitest"
import { type AnswerKeeping, type LspAnswers, noLspAnswers } from "../../src/lsp"
import {
  type EnrichmentCase,
  enrich,
  makeClassSymbol,
  makeMethodSymbol,
  THIS_FOO_CALLER,
  tsServer,
  workspaceUri,
} from "./fixtures/enrichment-ctx"
import {
  DOC_SYMBOL_METHOD,
  docSymbol,
  HOVER_METHOD,
  type MockHandler,
  type MockLspClient,
  mockServerFactory,
} from "./fixtures/mock-server"

const CALLER = "class C {\n  foo() {}\n  bar() {\n    this.foo()\n  }\n}"

/** `src/a.ts`, whose `this.foo()` is asked about, and `src/b.ts`, with no call to ask about. */
function twoFiles(): Pick<EnrichmentCase, "symbols" | "fileContents"> {
  return {
    symbols: [
      makeClassSymbol("src/a.ts", "C", 1),
      makeMethodSymbol("src/a.ts", "C", "bar", 3, [{ target: "this.foo", line: 4 }]),
      makeMethodSymbol("src/a.ts", "C", "foo", 2),
      makeClassSymbol("src/b.ts", "D", 1),
    ],
    fileContents: { "src/a.ts": CALLER, "src/b.ts": "class D {}" },
  }
}

const HOVER = { contents: "(method) C.foo(): void\n\n@throws {RangeError}" }

interface Run extends Partial<EnrichmentCase> {
  answers?: LspAnswers | undefined
  typesOf?: AnswerKeeping["typesOf"]
  hover?: MockHandler
}

/** A scan that keeps the answers, and the files its server was asked about; null for no server. */
async function scanKeeping({
  answers = noLspAnswers(),
  typesOf = () => "",
  hover,
  ...rest
}: Run = {}) {
  const factory = mockServerFactory((client: MockLspClient) =>
    client
      .installHandler(DOC_SYMBOL_METHOD, () => [docSymbol("C", 1, 6), docSymbol("D", 1, 6)])
      .installHandler(HOVER_METHOD, hover ?? (() => HOVER)),
  )
  const result = await enrich({
    ...twoFiles(),
    serverFactory: factory,
    keeping: { answers, typesOf },
    ...rest,
  })
  const client = factory.clients.get("ts")
  return { result, asked: client === undefined ? null : client.openFiles }
}

describe("a scan that keeps what language servers answer", () => {
  it("starts no server where every kept answer holds, and enriches as if it had asked", async () => {
    const first = await scanKeeping()
    const again = await scanKeeping({ answers: first.result.answers })

    expect(first.asked).toEqual([workspaceUri("src/a.ts"), workspaceUri("src/b.ts")])
    expect(again.asked).toBeNull()
    expect(again.result).toEqual({
      ...first.result,
      stats: { ...first.result.stats, requestsIssued: 0 },
    })
    const caller = again.result.symbols.find((symbol) => symbol.id === THIS_FOO_CALLER)
    expect(caller?.signature?.inferredThrows).toEqual(["RangeError"])
    expect(again.result.receiverHints.size).toBe(1)
  })

  it("carries its answers through a structured clone, as a scan on a worker thread hands them over", async () => {
    const { result } = await scanKeeping()

    const answers = structuredClone(result.answers)

    expect((await scanKeeping({ answers })).asked).toBeNull()
  })

  it.each<[string, Run, string[]]>([
    [
      "a file's text",
      { fileContents: { "src/a.ts": CALLER, "src/b.ts": "class D { }" } },
      ["src/b.ts"],
    ],
    ["what the types a file writes rest on", { typesOf: () => "moved" }, ["src/a.ts"]],
    ["what is known of those types, to nothing", { typesOf: () => null }, ["src/a.ts"]],
    [
      "the server's config",
      { lspConfig: tsServer({ args: ["--other"] }) },
      ["src/a.ts", "src/b.ts"],
    ],
  ])("asks about the files a change to %s reaches, and no other", async (_, change, files) => {
    const { result } = await scanKeeping()

    const { asked } = await scanKeeping({ answers: result.answers, ...change })

    expect(asked).toEqual(files.map(workspaceUri))
  })

  it("still holds the answers of a file edited while the server was lost, for when the edit is taken back", async () => {
    const { result } = await scanKeeping()
    const edited = { "src/a.ts": `${CALLER}\n`, "src/b.ts": "class D {}" }
    const lost = await scanKeeping({
      answers: result.answers,
      fileContents: edited,
      serverFactory: () => null,
    })

    expect(lost.result.stats?.languagesDisabled).toEqual(["ts"])
    expect((await scanKeeping({ answers: lost.result.answers })).asked).toBeNull()
  })

  it("keeps no answers of a file with a request that failed", async () => {
    const { result } = await scanKeeping({ hover: () => ({ kind: "timeout" }) })

    const again = await scanKeeping({ answers: result.answers })

    expect(again.asked).toEqual([workspaceUri("src/a.ts")])
    expect(again.result.stats?.hintsProduced).toBe(1)
  })

  it("asks again about a file that fell back, though its every request was answered", async () => {
    let now = 0
    const clock = {
      now: () => now,
      lspConfig: tsServer({ fileBudgetMs: 500, concurrency: 1 }),
      hover: () => {
        now += 400
        return HOVER
      },
    }
    const { symbols, fileContents } = twoFiles()
    const openedLate = mockServerFactory((client) =>
      client
        .installHandler(DOC_SYMBOL_METHOD, () => {
          now += 600
          return [docSymbol("D", 1, 6)]
        })
        .installHandler(HOVER_METHOD, () => HOVER),
    )

    const { result } = await scanKeeping({ ...clock, serverFactory: openedLate })
    expect(result.stats).toMatchObject({ filesFellBack: 2, filesEnriched: 0 })

    const again = await scanKeeping({ symbols, fileContents, answers: result.answers, ...clock })
    expect(again.asked).toEqual([workspaceUri("src/a.ts"), workspaceUri("src/b.ts")])
    expect(again.result.stats).toMatchObject({ filesFellBack: 0, filesEnriched: 2 })
  })

  it("keeps nothing unless it is told to", async () => {
    const result = await enrich({ ...twoFiles(), serverFactory: mockServerFactory() })

    expect(result.answers).toBeUndefined()
  })
})
