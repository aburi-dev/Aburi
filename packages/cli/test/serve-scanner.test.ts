import { appendFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { commitAll, initRepository, useScratchWorkspace } from "@aburi/test-support"
import { afterEach, describe, expect, it, vi } from "vitest"
import { errorMessage } from "../src/errors"
import { defaultGitRunner } from "../src/git/runner"
import {
  createWorkspaceScanner,
  type WorkspaceScanner,
  type WorkspaceScannerOptions,
} from "../src/serve/scanner"
import { writeStubRepository, writeStubWorkspace } from "./stub-language"
import { writeConfig, writeDiffWorkspace, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("serve-scanner")

const scanners: WorkspaceScanner[] = []

afterEach(async () => {
  for (const scanner of scanners.splice(0)) await scanner.close()
  vi.restoreAllMocks()
})

async function scannerOf(
  options: Partial<WorkspaceScannerOptions> = {},
): Promise<WorkspaceScanner> {
  const scanner = await createWorkspaceScanner({
    cwd: workspace.root,
    base: "HEAD",
    cache: true,
    concurrency: 1,
    log: () => {},
    warn: () => {},
    ...options,
  })
  scanners.push(scanner)
  return scanner
}

/** How many worktrees git has checked out since the spy began. */
function checkouts(): () => number {
  const run = vi.spyOn(defaultGitRunner, "run")
  return () => run.mock.calls.filter(([args]) => args[0] === "worktree" && args[1] === "add").length
}

describe("createWorkspaceScanner — what each scan compares", () => {
  it("matches by name and signature at the config's threshold, as aburi diff does", async () => {
    await writeStubRepository(
      workspace.root,
      { base: ["a.stub"], head: ["a.stub"] },
      { diff: { nameSignatureThreshold: 0.5 } },
    )
    const { document } = await (await scannerOf()).scan()
    expect(document.diff?.matching).toEqual({ nameSignatureThreshold: 0.5 })
  })

  it("reads the base from its last scan until its commit, the config or the code that extracts changes", async () => {
    await writeStubRepository(workspace.root, { base: ["a.stub"], head: ["a.stub", "b.stub"] })
    const checkedOut = checkouts()
    const scanner = await scannerOf()
    const counts: number[] = []
    const added = async (): Promise<string[]> => {
      const { document } = await scanner.scan()
      counts.push(checkedOut())
      return document
        .changes()
        .filter(({ change }) => change.status === "added")
        .map(({ symbol }) => symbol.name)
        .sort()
    }

    expect(await added()).toEqual(["b_stub"])
    await writeFile(join(workspace.root, "c.stub"), "c.stub")
    expect(await added()).toEqual(["b_stub", "c_stub"])
    await writeConfig(workspace.root, { languages: ["./lang-stub.mjs"], ignore: ["c.stub"] })
    expect(await added()).toEqual(["b_stub"])
    await appendFile(join(workspace.root, "lang-stub.mjs"), "\n// rebuilt\n")
    expect(await added()).toEqual(["b_stub"])
    await commitAll(workspace.root, "next")
    expect(await added()).toEqual([])

    expect(counts).toEqual([1, 1, 2, 3, 4])
  })

  it("shows the lines of an edit, whether it scanned the base or kept it", async () => {
    const accented = "src/cafe\u0301.ts"
    const source = (word: string) => `export function label() {\n  return tag("${word}")\n}\n`
    await writeDiffWorkspace(workspace.root, {
      "src/a.ts": source("a"),
      [accented]: source("b"),
    })
    await initRepository(workspace.root)
    await commitAll(workspace.root, "base")
    const checkedOut = checkouts()
    const scanner = await scannerOf()
    const linesAfter = async (path: string, word: string): Promise<(readonly string[])[]> => {
      await writeFileAt(workspace.root, path, source(word))
      const { document } = await scanner.scan()
      return document.changes().map(({ projection }) => projection.lines)
    }
    const edit = (before: string, after: string) => [
      `- source     return tag("${before}")  base L2`,
      `+ source     return tag("${after}")  L2`,
    ]

    expect(await linesAfter("src/a.ts", "c")).toEqual([edit("a", "c")])
    expect(await linesAfter(accented, "d")).toEqual([edit("a", "c"), edit("b", "d")])
    expect(checkedOut()).toBe(1)
  })

  it("scans the base every time when it keeps no extraction cache", async () => {
    await writeStubRepository(workspace.root, { base: ["a.stub"], head: ["a.stub"] })
    const checkedOut = checkouts()
    const scanner = await scannerOf({ cache: false })
    await scanner.scan()
    await scanner.scan()
    expect(checkedOut()).toBe(2)
  })
})

describe("createWorkspaceScanner — why it compares nothing", () => {
  it("passes on what git says of a repository it cannot read", async () => {
    await writeStubRepository(workspace.root, { base: ["a.stub"], head: ["a.stub"] })
    await appendFile(join(workspace.root, ".git", "config"), "[core\n")
    const { uncompared } = await (await scannerOf()).scan()
    expect(uncompared).toMatch(
      /^git cannot read the workspace's repository: fatal: bad config line \d+ in file \.git[\\/]config$/,
    )
  })

  it("says a repository has no commit only when it has none", async () => {
    await writeStubWorkspace(workspace.root, ["a.stub"])
    await initRepository(workspace.root)
    const { uncompared } = await (await scannerOf()).scan()
    expect(uncompared).toBe("the workspace has no git commit checked out")
  })
})

describe("createWorkspaceScanner — a scan that fails", () => {
  it("says a plugin the working tree's config names and cannot load as aburi scan does, naming no revision", async () => {
    await writeStubRepository(
      workspace.root,
      { base: ["a.stub"], head: ["a.stub"] },
      { effects: ["effects-nope"] },
    )
    const error = await (await scannerOf())
      .scan()
      .then(() => null)
      .catch((thrown: unknown) => thrown)
    expect(errorMessage(error)).toMatch(/^Failed to import plugin "effects-nope"/)
  })
})
