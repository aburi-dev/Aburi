import { chmod, mkdir, readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import {
  commitAll,
  fakeLanguageServer,
  gitTestEnv,
  initRepository,
  linkDirectory,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffResult, LspServerConfig } from "@aburi/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { defaultGitRunner } from "../../src/git/runner"
import { createWorkspaceScanner } from "../../src/serve/scanner"
import { defaultOutput, writeConfig } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("lsp-diff")

useBuiltBin()

// Only a language server says that the class `mix(Base)` returns has the `save` that `this.save()`
// calls, so a side with none reads `run` without the request `save` makes.
const BASE = [
  "export class Base {",
  "  save(): Promise<Response> {",
  '    return fetch("https://example.com/save", { method: "POST" })',
  "  }",
  "}",
  "",
  "export function mix<T extends new (...args: any[]) => object>(B: T) {",
  "  return class extends B {}",
  "}",
  "",
]

const CHILD = [
  "export class Child extends mix(Base) {",
  "  run(): Promise<Response> {",
  "    return this.save()",
  "  }",
  "}",
]

beforeEach(async () => {
  await workspace.writeSources({
    "package.json": ['{"name":"demo","private":true}'],
    ".gitignore": ["node_modules/", ".aburi/"],
    "src/mixin.ts": [...BASE, ...CHILD],
  })
  await initRepository(workspace.root)
})

afterEach(async () => {
  vi.restoreAllMocks()
  await removeWorktreeTempDirs(workspace.root)
})

async function commitWithServer(server: LspServerConfig): Promise<void> {
  await writeConfig(workspace.root, {
    languages: ["lang-typescript"],
    effects: ["effects-fetch"],
    lsp: {
      enabled: true,
      // Starting Node on a loaded machine can take seconds.
      servers: { ts: { ...server, requestTimeoutMs: 10_000, fileBudgetMs: 60_000 } },
    },
  })
  await commitAll(workspace.root, "c1")
}

const INSTALLED_NAME = "aburi-installed-node"

const installedFile = (): string =>
  join("node_modules/.bin", process.platform === "win32" ? `${INSTALLED_NAME}.cmd` : INSTALLED_NAME)

/** Node under a name only the working tree's installed commands hold, as a package manager writes one. */
async function installServer(): Promise<void> {
  await workspace.writeSource(
    installedFile(),
    process.platform === "win32"
      ? `@"${process.execPath}" %*\r\n`
      : `#!/bin/sh\nexec "${process.execPath}" "$@"\n`,
  )
  await chmod(join(workspace.root, installedFile()), 0o755)
}

const installedServer = (): LspServerConfig => ({
  ...fakeLanguageServer("answers"),
  command: INSTALLED_NAME,
})

const RUN = "ts:src/mixin.ts#Child.run"

const ENRICHED = "LSP receiver hints: 1 produced · 1 resolved a call · 0 rejected."

describe("aburi diff <base>..<head> with LSP enrichment on", () => {
  async function diffOfUnchangedCode() {
    const { code, stderr } = await runBin(
      workspace.root,
      ["diff", "HEAD..HEAD"],
      gitTestEnv(workspace.root),
    )
    expect(code, stderr).toBe(0)
    const diff = await readFile(defaultOutput(workspace.root, "diff.json"), "utf8")
    return { stderr, symbols: (JSON.parse(diff) as DiffResult).symbols }
  }

  it("asks a server only the working tree installs about both sides", async () => {
    await installServer()
    await commitWithServer(installedServer())

    const { stderr, symbols } = await diffOfUnchangedCode()

    expect(symbols).toEqual([])
    expect(stderr).toContain(`base ref "HEAD": ${ENRICHED}`)
    expect(stderr).toContain(`head (working tree): ${ENRICHED}`)
  })

  it("resolves what comes from a workspace package on both sides, by the links the working tree has", async () => {
    await workspace.writeSources({
      "packages/base/package.json": ['{"name":"@demo/base","main":"./src/index.ts"}'],
      "packages/base/src/index.ts": BASE,
      "src/mixin.ts": ['import { Base, mix } from "@demo/base"', "", ...CHILD],
    })
    await mkdir(join(workspace.root, "node_modules/@demo"), { recursive: true })
    await linkDirectory(
      join(workspace.root, "packages/base"),
      join(workspace.root, "node_modules/@demo/base"),
    )
    await commitWithServer(fakeLanguageServer("answers"))

    const { stderr, symbols } = await diffOfUnchangedCode()

    expect(symbols).toEqual([])
    expect(stderr).toContain(`base ref "HEAD": ${ENRICHED}`)
    expect(stderr).toContain(`head (working tree): ${ENRICHED}`)
  })

  it("enriches neither side where one loses the server, and says so once", async () => {
    await commitWithServer(fakeLanguageServer("answers", { refusesRoot: "aburi-worktree-" }))

    const { stderr, symbols } = await diffOfUnchangedCode()

    expect(symbols).toEqual([])
    expect(stderr.split("\n").filter((line) => line.includes("left out of both sides"))).toEqual([
      '⚠ LSP enrichment is left out of both sides for ts: base ref "HEAD" lost the language server, and what only one side resolves would read as a change.',
    ])
    expect(stderr.match(/LSP receiver hints/g)).toHaveLength(1)
  })
})

describe("the base a served workspace keeps, with LSP enrichment on", () => {
  it("is scanned again once a server it had to do without answers, and kept from then on", async () => {
    await commitWithServer(installedServer())
    const git = vi.spyOn(defaultGitRunner, "run")
    const scanner = await createWorkspaceScanner({
      cwd: workspace.root,
      base: "HEAD",
      cache: true,
      concurrency: 1,
      log: () => {},
      warn: () => {},
    })
    const seen: { reaches: string[]; changes: number; checkouts: number }[] = []
    const scan = async (): Promise<void> => {
      const { document } = await scanner.scan()
      const run = document.ir.symbols.find((symbol) => symbol.id === RUN)
      seen.push({
        reaches: (run?.effects ?? []).map((effect) => effect.id),
        changes: document.changes().length,
        checkouts: git.mock.calls.filter(([args]) => args[1] === "add").length,
      })
    }

    try {
      await scan()
      await installServer()
      await scan()
      await scan()
      await rm(join(workspace.root, installedFile()))
      await scan()
      await installServer()
      await scan()
    } finally {
      await scanner.close()
    }

    const [untyped, typed] = [[], ["network.http"]]
    expect(seen).toEqual([
      { reaches: untyped, changes: 0, checkouts: 1 },
      { reaches: typed, changes: 0, checkouts: 2 },
      { reaches: typed, changes: 0, checkouts: 2 },
      { reaches: untyped, changes: 0, checkouts: 3 },
      { reaches: typed, changes: 0, checkouts: 3 },
    ])
  })
})
