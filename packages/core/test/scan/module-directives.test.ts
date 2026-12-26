import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { oneSymbolPerFile, scanStubs } from "../fixtures/plugins"

const workspace = useScratchWorkspace("module-directives")

/** Reads each line `use …` as a directive, and refuses a file with a line `refuse`. */
const language = oneSymbolPerFile({
  parseFile: async ({ content }) => {
    const lines = content.split("\n")
    const refused = lines.includes("refuse")
    return {
      tree: {},
      errors: refused ? [{ message: "refused", line: 1, column: 1, recoverable: false }] : [],
      imports: [],
      directives: lines.filter((line) => line.startsWith("use ")),
    }
  },
})

async function scanFiles(files: Record<string, string>) {
  for (const [name, content] of Object.entries(files)) await workspace.writeSource(name, content)
  return (await scanStubs(workspace.root, { languages: [language] })).ir
}

describe("moduleDirectives — the Document names the modules that open with one", () => {
  it("lists each such file by path, and none the scan gave up on", async () => {
    const ir = await scanFiles({
      "z/last.stub": "use server\nuse cache",
      "a.stub": "use client",
      "plain.stub": "ok",
      "refused.stub": "use client\nrefuse",
    })

    expect(ir.moduleDirectives).toEqual([
      { file: "a.stub", directives: ["use client"] },
      { file: "z/last.stub", directives: ["use cache", "use server"] },
    ])
    expect(irSchemaViolations(ir)).toEqual([])
  })

  it("is empty rather than absent when no module opens with one", async () => {
    const ir = await scanFiles({ "plain.stub": "ok" })

    expect(ir.moduleDirectives).toEqual([])
    expect(irSchemaViolations(ir)).toEqual([])
  })
})
