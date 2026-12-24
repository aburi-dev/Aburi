import { existsSync } from "node:fs"
import { appendFile, chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import {
  commitAll,
  fakeLanguageServer,
  git,
  gitTestEnv,
  initRepository,
  linkDirectory,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { DiffResult, LspServerConfig } from "@aburi/types"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { linkInstalledDependencies } from "../../src/git/installed-dependencies"
import { defaultGitRunner } from "../../src/git/runner"
import { createWorkspaceScanner, type WorkspaceScanner } from "../../src/serve/scanner"
import { defaultOutput, writeConfig } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

vi.mock("../../src/git/installed-dependencies", { spy: true })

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
    expect(existsSync(join(workspace.root, installedFile()))).toBe(true)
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
    expect(
      existsSync(join(workspace.root, "node_modules/@demo/base/src/index.ts")),
      "what the base's checkout linked to outlives it",
    ).toBe(true)
  })

  it.each([
    ["base", 'base ref "HEAD"', () => "aburi-worktree-"],
    [
      "head",
      "head (working tree)",
      () => `${basename(dirname(workspace.root))}/${basename(workspace.root)}`,
    ],
  ])(
    "enriches neither side where the %s loses the server, and says so once",
    async (_, side, root) => {
      await commitWithServer(fakeLanguageServer("answers", { refusesRoot: root() }))

      const { stderr, symbols } = await diffOfUnchangedCode()

      expect(symbols).toEqual([])
      expect(stderr.split("\n").filter((line) => line.includes("left out of both sides"))).toEqual([
        `⚠ LSP enrichment is left out of both sides for ts: ${side} lost the language server, and what only one side resolves would read as a change.`,
      ])
      expect(stderr.match(/LSP receiver hints/g)).toHaveLength(1)
    },
  )
})

const twice = (files: readonly string[]): string[] => [...files, ...files].sort()

describe("a served workspace with LSP enrichment on", () => {
  const scannerOver = (options: { cache: boolean; lsp?: boolean }): Promise<WorkspaceScanner> =>
    createWorkspaceScanner({
      cwd: workspace.root,
      base: "HEAD",
      concurrency: 1,
      log: () => {},
      warn: () => {},
      ...options,
    })

  it("scans the base again once a server it had to do without answers, and keeps it from then on", async () => {
    await commitWithServer(installedServer())
    const git = vi.spyOn(defaultGitRunner, "run")
    const scanner = await scannerOver({ cache: true })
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
      await appendFile(join(workspace.root, "src/mixin.ts"), "// Asked about again.\n")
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

  it("scans the base again after a scan whose checkout could not be linked", async () => {
    await commitWithServer(fakeLanguageServer("answers"))
    vi.mocked(linkInstalledDependencies).mockRejectedValueOnce(new Error("EPERM"))
    const scanner = await scannerOver({ cache: true })
    const reached: string[][] = []

    try {
      for (let scan = 0; scan < 2; scan++) {
        const { document } = await scanner.scan()
        const run = document.ir.symbols.find((symbol) => symbol.id === RUN)
        reached.push((run?.effects ?? []).map((effect) => effect.id))
        expect(document.changes()).toEqual([])
      }
    } finally {
      await scanner.close()
    }

    expect(reached).toEqual([[], ["network.http"]])
  })

  describe("asks the server", () => {
    const log = (): string => join(workspace.root, "node_modules/requests.log")
    const FILES = ["apart.ts", "base.ts", "child.ts"]

    /** Runs `edit`, scans, and lists what the scan started and which files it asked about, sorted. */
    async function askedAfter(
      scanner: WorkspaceScanner,
      edit: () => Promise<unknown> = async () => {},
    ): Promise<{ servers: number; files: string[] }> {
      await edit()
      await writeFile(log(), "")
      await scanner.scan()
      const lines = (await readFile(log(), "utf8")).split("\n")
      return {
        servers: lines.filter((line) => line === "initialize").length,
        files: lines.flatMap((line) => /^textDocument\/didOpen (.*)$/.exec(line)?.[1] ?? []).sort(),
      }
    }

    const save = (file: string) => () =>
      appendFile(join(workspace.root, "src", file), "// Saved.\n")

    beforeEach(async () => {
      await rm(join(workspace.root, "src"), { recursive: true })
      await mkdir(join(workspace.root, "node_modules"))
      await workspace.writeSources({
        "src/base.ts": BASE,
        "src/child.ts": ['import { Base, mix } from "./base"', "", ...CHILD],
        "src/apart.ts": ["export class Apart {", "  go() {", "    this.go()", "  }", "}"],
      })
      await commitWithServer(fakeLanguageServer("answers", { log: log() }))
    })

    it("about the files a save can reach, and starts none where there are none", async () => {
      // Git for Windows sets this, and the base's checkout then ends its lines as no save here does.
      await git(["config", "core.autocrlf", "true"], workspace.root)
      const scanner = await scannerOver({ cache: true })
      try {
        expect(await askedAfter(scanner)).toEqual({ servers: 2, files: twice(FILES) })
        expect(await askedAfter(scanner)).toEqual({ servers: 0, files: [] })
        expect(await askedAfter(scanner, save("apart.ts"))).toEqual({
          servers: 1,
          files: ["apart.ts"],
        })
        expect(await askedAfter(scanner, save("base.ts"))).toEqual({
          servers: 1,
          files: ["base.ts", "child.ts"],
        })
        expect(
          await askedAfter(scanner, () => workspace.writeSource("tsconfig.json", "{}\n")),
        ).toEqual({ servers: 1, files: ["apart.ts", "child.ts"] })
        // The base is checked out and scanned again, and holds what the working tree held.
        expect(await askedAfter(scanner, () => commitAll(workspace.root, "c2"))).toEqual({
          servers: 0,
          files: [],
        })
      } finally {
        await scanner.close()
      }
    })

    it.each([
      ["about every file with no extraction cache", { cache: false }, 2, twice(FILES)],
      ["nothing with enrichment turned off", { cache: true, lsp: false }, 0, []],
    ])("%s", async (_, options, servers, files) => {
      const scanner = await scannerOver(options)
      try {
        for (const edit of [async () => {}, save("apart.ts")]) {
          expect(await askedAfter(scanner, edit)).toEqual({ servers, files })
        }
      } finally {
        await scanner.close()
      }
    })
  })
})
