import { basename } from "node:path"
import { type LspAnswers, type LspClient, type LspFailure, noLspAnswers } from "@aburi/core"
import { useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("kept-lsp-answers")

/** A class whose `this.go()` a server is asked about, behind `imports`. */
const asking = (...imports: string[]): string[] => [
  ...imports,
  "export class Asking {",
  "  go(): void {",
  "    this.go()",
  "  }",
  "}",
]

const TYPES = "export interface Shape { side: number }"

beforeEach(async () => {
  await workspace.writeSources({
    "package.json": ['{ "name": "demo", "private": true, "imports": { "#own/*": "./own/*.ts" } }'],
    "tsconfig.json": ['{ "compilerOptions": { "paths": { "@lib/*": ["./lib/*"] } } }'],
    "src/types.ts": [TYPES],
    "src/index.ts": ['export * from "./types"'],
    "lib/types.ts": [TYPES],
    "own/types.ts": [TYPES],
    "src/apart.ts": asking(),
  })
})

/** Scans with `answers` to read, and lists the files the server was asked about, sorted. */
async function scanAsking(answers: LspAnswers): Promise<{ asked: string[]; answers: LspAnswers }> {
  const asked: string[] = []
  const client: LspClient = {
    initialize: async () => ({ capabilities: {} }),
    didOpen: async (uri) => {
      asked.push(basename(uri))
      return null
    },
    didClose: async () => null,
    request: async <T>(method: string): Promise<T | LspFailure> =>
      (method === "textDocument/documentSymbol" ? [] : null) as T,
    shutdown: async () => {},
  }
  const result = await scanTypeScript(
    workspace.root,
    { lsp: { enabled: true, servers: { ts: { command: "stub", args: [] } } } },
    { lspServerFactory: () => client, lspAnswers: answers },
  )
  return { asked: asked.sort(), answers: result.lspAnswers ?? noLspAnswers() }
}

describe("a file whose language server answers are kept", () => {
  it.each([
    ["a type import", 'import type { Shape } from "./types"', "src/types.ts"],
    ["an export through another module", 'import { Shape } from "./index"', "src/types.ts"],
    ["a path mapping", 'import { Shape } from "@lib/types"', "lib/types.ts"],
    ["an import type", 'type Shape = import("./types").Shape', "src/types.ts"],
    ["an import assignment", 'import types = require("./types")', "src/types.ts"],
    ["a dynamic import", 'const types = import("./types")', "src/types.ts"],
  ])("is asked about again once what it reaches by %s changes", async (_, imports, reached) => {
    await workspace.writeSources({ "src/asking.ts": asking(imports) })
    const first = await scanAsking(noLspAnswers())
    expect((await scanAsking(first.answers)).asked).toEqual([])

    await workspace.writeSources({ [reached]: ["export interface Shape { side: string }"] })

    expect((await scanAsking(first.answers)).asked).toEqual(["asking.ts", "types.ts"])
  })

  it("is asked about each time while it imports by a subpath its package maps", async () => {
    await workspace.writeSources({
      "src/asking.ts": asking('import type { Shape } from "#own/types"'),
    })
    const first = await scanAsking(noLspAnswers())

    expect((await scanAsking(first.answers)).asked).toEqual(["asking.ts"])
  })
})
