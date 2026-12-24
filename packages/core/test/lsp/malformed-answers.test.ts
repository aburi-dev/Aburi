import { fakeLanguageServer, recordingLogger } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { ErrorCodes, type Message } from "vscode-jsonrpc/node"
import { messageDecoder, UnreadableMessage } from "../../src/lsp/message-decoder"
import { enrich, makeClassSymbol, thisFooFile, tsServer } from "./fixtures/enrichment-ctx"
import {
  DOC_SYMBOL_METHOD,
  docSymbol,
  documentSymbolServer,
  HOVER_METHOD,
} from "./fixtures/mock-server"

const TRUNCATED_ANSWER = '{"jsonrpc":"2.0","id":<id>,"result":['

// Long enough that waiting one out would time the test out.
const NEVER_WAITED_OUT = {
  initializeTimeoutMs: 60_000,
  requestTimeoutMs: 60_000,
  fileBudgetMs: 60_000,
}

async function decode(text: string): Promise<Message> {
  return messageDecoder.decode(Buffer.from(text), { charset: "utf-8" })
}

describe("a message that is no JSON", () => {
  it.each([
    ["an answer cut short", '{"jsonrpc":"2.0","id":7,"result":[', 7],
    ["an error cut short, laid out with spaces", '{ "jsonrpc": "2.0", "id": 12, "error": {', 12],
    ["an answer that leaves the version out", '{"id":3,"result":{]}', 3],
  ])("fails the request %s names", async (_, text, id) => {
    expect(await decode(text)).toMatchObject({ id, error: { code: ErrorCodes.ParseError } })
  })

  it.each([
    ["a notification of the server's", '{"jsonrpc":"2.0","method":"$/progress","params":{', false],
    [
      "a request of the server's own",
      '{"jsonrpc":"2.0","id":7,"method":"workspace/configuration",',
      false,
    ],
    ["one named by a string", '{"id":"a","method":"workspace/configuration",', false],
    ["an id past the result", '{"jsonrpc":"2.0","result":[{"id":7,"error":1},', true],
    ["text that names no request", "Listening on stdio", true],
  ])("is left to the connection for %s", async (_, text, mayAnswer) => {
    const error = await decode(text).catch((thrown: unknown) => thrown)

    expect(error).toBeInstanceOf(UnreadableMessage)
    expect(error).toMatchObject({ mayAnswer })
  })

  it("fails the documentSymbol request it answers at once, and the file goes on", async () => {
    const server = fakeLanguageServer("answers", {
      bodies: { [DOC_SYMBOL_METHOD]: TRUNCATED_ANSWER },
    })

    const enrichment = await enrich({
      symbols: [makeClassSymbol("src/a.ts", "C", 1), makeClassSymbol("src/b.ts", "D", 1)],
      fileContents: { "src/a.ts": "class C {}", "src/b.ts": "class D {}" },
      lspConfig: tsServer({ ...server, ...NEVER_WAITED_OUT }),
      workspaceRoot: process.cwd(),
    })

    expect(enrichment.stats).toMatchObject({
      requestsFailed: 2,
      requestsTimedOut: 0,
      filesEnriched: 2,
      languagesDisabled: [],
    })
  })

  it("falls a file back once three hovers in a row are answered so", async () => {
    const server = fakeLanguageServer("answers", { bodies: { [HOVER_METHOD]: TRUNCATED_ANSWER } })
    const { symbols, fileContents } = thisFooFile()
    const calls = [4, 5, 6].map((line) => ({ target: "this.foo", line, resolved: null }))

    const enrichment = await enrich({
      symbols: symbols.map((symbol) => (symbol.calls.length === 0 ? symbol : { ...symbol, calls })),
      fileContents: {
        "src/a.ts": (fileContents["src/a.ts"] ?? "").replace(
          "    this.foo()\n",
          "    this.foo()\n".repeat(3),
        ),
      },
      lspConfig: tsServer({ ...server, ...NEVER_WAITED_OUT }),
      workspaceRoot: process.cwd(),
    })

    expect(enrichment.stats).toMatchObject({
      requestsFailed: 3,
      requestsTimedOut: 0,
      filesFellBack: 1,
      languagesDisabled: [],
    })
  })

  it("fails initialize at once, and says why", async () => {
    const logger = recordingLogger()
    const server = fakeLanguageServer("answers", { bodies: { initialize: "{this is not json" } })

    const enrichment = await enrich({
      ...thisFooFile(),
      lspConfig: tsServer({ ...server, ...NEVER_WAITED_OUT }),
      workspaceRoot: process.cwd(),
      logger,
    })

    expect(enrichment.stats?.languagesDisabled).toEqual(["ts"])
    expect(logger.warnings).toEqual([
      expect.stringContaining("initialize failed for ts (parse-error: "),
    ])
  })
})

describe("a documentSymbol answer of the wrong shape", () => {
  const usable = docSymbol("C", 1, 6)
  const symbols = [makeClassSymbol("src/a.ts", "C", 1)]
  const fileContents = { "src/a.ts": "class C {}" }

  it.each<[string, unknown]>([
    ["an object", { weird: true }],
    ["a string", "none"],
    ["a number", 0],
  ])("fails that request alone where it is %s", async (_, answer) => {
    const logger = recordingLogger()

    const enrichment = await enrich({
      symbols,
      fileContents,
      serverFactory: documentSymbolServer(() => answer),
      logger,
    })

    expect(enrichment.stats).toMatchObject({
      requestsFailed: 1,
      filesEnriched: 1,
      languagesDisabled: [],
    })
    expect(logger.warnings).toEqual([])
  })

  it.each<[string, unknown]>([
    ["is null", null],
    ["is a string", "C"],
    ["has a null range", { ...usable, range: null, selectionRange: null }],
    ["has a range with no end", { ...usable, range: { start: usable.range.start } }],
    [
      "has a range whose lines are words",
      { ...usable, range: { start: { line: "0", character: 0 }, end: usable.range.end } },
    ],
    [
      "has a range that ends ahead of its line",
      { ...usable, range: { ...usable.range, end: { line: 0, character: -1 } } },
    ],
    ["has no name", { ...usable, name: undefined }],
    ["is flat and has no location", { name: "C", kind: 5 }],
    ["is flat and has a null range", { name: "C", kind: 5, location: { uri: "", range: null } }],
  ])("passes over an entry that %s, and reads the next", async (_, entry) => {
    const enrichment = await enrich({
      symbols,
      fileContents,
      serverFactory: documentSymbolServer(() => [entry, usable]),
    })

    expect(enrichment.symbols[0]?.source).toMatchObject({ startColumn: 7, endColumn: 8 })
    expect(enrichment.stats).toMatchObject({ requestsFailed: 0, filesEnriched: 1 })
  })

  it("places a declaration nowhere whose name is on a line the file does not have", async () => {
    const past = { line: 2 ** 31 - 1, character: 0 }

    const enrichment = await enrich({
      symbols,
      fileContents: { "src/a.ts": "@sealed class C {}" },
      serverFactory: documentSymbolServer(() => [
        { ...usable, selectionRange: { start: past, end: past } },
      ]),
    })

    expect(enrichment.symbols[0]?.source).toMatchObject({ startColumn: null, endColumn: null })
  })

  it("reads the children of an entry it passes over, and an entry whose name has no range", async () => {
    const enrichment = await enrich({
      symbols,
      fileContents,
      serverFactory: documentSymbolServer(() => [
        { ...usable, range: null, children: [{ ...usable, selectionRange: null }] },
      ]),
    })

    expect(enrichment.symbols[0]?.source).toMatchObject({ startColumn: 7, endColumn: 8 })
  })
})
