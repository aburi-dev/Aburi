import { irSchemaViolations, spend, useScratchWorkspace } from "@aburi/test-support"
import type { Config, ParseError, PartlyReadFile } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { checkIRIntegrity } from "../../src"
import { oneSymbolPerFile, scanStubs } from "../fixtures/plugins"

const workspace = useScratchWorkspace("partly-read-files")

/** Recovers from each line `error`, refuses a file with a line `refuse`, and spends 250ms on one with a line `slow`. */
const language = oneSymbolPerFile({
  parseFile: async ({ content }) => {
    const lines = content.split(/\r?\n/)
    if (lines.includes("slow")) spend(250)
    const errors = lines.flatMap((text, index): ParseError[] =>
      text === "error" || text === "refuse"
        ? [{ message: text, line: index + 1, column: 1, recoverable: text === "error" }]
        : [],
    )
    return { tree: {}, errors: errors.reverse(), imports: [] }
  },
})

async function scanFiles(files: Record<string, string>, config: Config = {}) {
  for (const [name, content] of Object.entries(files)) await workspace.writeSource(name, content)
  return (await scanStubs(workspace.root, { config, languages: [language] })).ir
}

const anyHash = expect.stringMatching(/^[0-9a-f]{12}$/)

describe("stats.partlyReadFiles — the Document names what it read with errors", () => {
  it("lists each such file by path, with how many errors it holds and the first one's line", async () => {
    const ir = await scanFiles({
      "whole.stub": "ok",
      "z/last.stub": "error\nok\nerror",
      "a.stub": "ok\nok\nerror",
    })

    expect(ir.stats.partlyReadFiles).toEqual([
      { path: "a.stub", errorCount: 1, firstErrorLine: 3, contentHash: anyHash },
      { path: "z/last.stub", errorCount: 2, firstErrorLine: 1, contentHash: anyHash },
    ])
    expect([ir.stats.totalFiles, ir.stats.parsedFiles]).toEqual([3, 3])
    expect(checkIRIntegrity(ir)).toEqual([])
    expect(irSchemaViolations(ir)).toEqual([])
  })

  it("is empty rather than absent when every file was read whole", async () => {
    const ir = await scanFiles({ "whole.stub": "ok" })

    expect(ir.stats.partlyReadFiles).toEqual([])
    expect(irSchemaViolations(ir)).toEqual([])
  })

  it("leaves a file the scan gave up on to skippedFiles, whatever errors it held", async () => {
    const ir = await scanFiles(
      { "refused.stub": "error\nrefuse", "slow.stub": "error\nslow", "kept.stub": "error" },
      { parseTimeoutMs: 100 },
    )

    expect(ir.stats.partlyReadFiles?.map((file) => file.path)).toEqual(["kept.stub"])
    expect(ir.stats.skippedFiles).toEqual([
      { path: "refused.stub", reason: "parse-failed" },
      { path: "slow.stub", reason: "parse-timeout" },
    ])
    expect(checkIRIntegrity(ir)).toEqual([])
  })

  it("hashes a file's text, whichever line endings it was checked out with", async () => {
    const ir = await scanFiles({
      "crlf.stub": "ok\r\nerror\r\n",
      "lf.stub": "ok\nerror\n",
      "other.stub": "okay\nerror\n",
    })
    const [crlf, lf, other] = (ir.stats.partlyReadFiles ?? []).map((file) => file.contentHash)

    expect(crlf).toBe(lf)
    expect(other).not.toBe(lf)
  })

  it.each([0, -1, Number.NaN, 1.5])(
    "says line 1 for an error a plugin puts on line %s",
    async (line) => {
      const misplacing = oneSymbolPerFile({
        parseFile: async () => ({
          tree: {},
          errors: [{ message: "error", line, column: 1, recoverable: true }],
          imports: [],
        }),
      })
      await workspace.writeSource("a.stub", "ok")
      const { ir } = await scanStubs(workspace.root, { languages: [misplacing] })

      expect(ir.stats.partlyReadFiles).toEqual<PartlyReadFile[]>([
        { path: "a.stub", errorCount: 1, firstErrorLine: 1, contentHash: anyHash },
      ])
      expect(checkIRIntegrity(ir)).toEqual([])
    },
  )
})
