import { existsSync } from "node:fs"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import {
  commitAll,
  fakeLanguageServer,
  initRepository,
  linkedWorktrees,
  useScratchWorkspace,
} from "@aburi/test-support"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  linkInstalledDependencies,
  unlinkInstalledDependencies,
} from "../src/git/installed-dependencies"
import { diffIn } from "./run-diff"
import { TYPESCRIPT, writeConfig } from "./workspace"

const written = vi.hoisted(() => ({ toStderr: [] as string[] }))

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return {
    ...actual,
    writeSync: (fd: number, text: string): number =>
      fd === 2 ? written.toStderr.push(text) : actual.writeSync(fd, text),
  }
})

vi.mock("../src/git/installed-dependencies", { spy: true })

const workspace = useScratchWorkspace("diff-linked-checkout")

const at = (path: string): string => join(workspace.root, path)
const REQUESTS = "requests.log"

/** The checkouts of the run, removed once the test is over where the run left one. */
const left: string[] = []

beforeEach(async () => {
  await workspace.writeSources({
    "package.json": ['{"name":"demo","private":true}'],
    ".gitignore": ["node_modules/", "out/", REQUESTS],
    "src/one.ts": ["export class One {", "  go() {", "    this.go()", "  }", "}"],
    "node_modules/left/package.json": ["{}"],
  })
  await initRepository(workspace.root)
})

afterEach(async () => {
  vi.clearAllMocks()
  written.toStderr.length = 0
  for (const checkout of left.splice(0)) {
    unlinkInstalledDependencies(join(checkout, "node_modules"))
    await rm(join(checkout, "../.."), { recursive: true, force: true })
  }
})

async function commitWithLsp(enabled: boolean): Promise<void> {
  await writeConfig(workspace.root, {
    ...TYPESCRIPT,
    lsp: {
      enabled,
      servers: { ts: { ...fakeLanguageServer("answers", { log: at(REQUESTS) }) } },
    },
  })
  await commitAll(workspace.root, "c1")
}

const diffOfUnchangedCode = () => diffIn(workspace.root, "HEAD..HEAD", { parallelScans: false })

function busyOnce(): void {
  vi.mocked(unlinkInstalledDependencies).mockImplementationOnce(() => {
    throw new Error("EBUSY: resource busy or locked")
  })
}

describe("aburi diff — a checkout given links to the installed dependencies", () => {
  it.each([
    ["links them and removes the links while LSP enrichment is on", true, 1],
    ["links none while it is off", false, 0],
  ])("%s", async (_, enabled, linkings) => {
    await commitWithLsp(enabled)

    const { warnings } = await diffOfUnchangedCode()

    expect(warnings.filter((line) => line.includes("inked"))).toEqual([])
    expect(linkInstalledDependencies).toHaveBeenCalledTimes(linkings)
    expect(unlinkInstalledDependencies).toHaveBeenCalledTimes(linkings)
    expect(await linkedWorktrees(workspace.root)).toEqual([])
    expect(existsSync(at("node_modules/left/package.json"))).toBe(true)
  })

  it("asks a server about neither side where they cannot be linked", async () => {
    await commitWithLsp(true)
    vi.mocked(linkInstalledDependencies).mockRejectedValueOnce(new Error("EPERM: not permitted"))

    const { warnings, diff } = await diffOfUnchangedCode()

    expect(diff.symbols).toEqual([])
    expect(existsSync(at(REQUESTS))).toBe(false)
    expect(warnings.filter((line) => line.includes("left out of both sides"))).toEqual([
      '⚠ LSP enrichment is left out of both sides for ts: the installed dependencies could not be linked into the checkout of base ref "HEAD" (EPERM: not permitted), and what only one side resolves would read as a change.',
    ])
  })

  it("leaves a checkout that still holds a link where it is, and says how to remove it", async () => {
    await commitWithLsp(true)
    busyOnce()

    const { warnings } = await diffOfUnchangedCode()

    // As the run writes its path: git lists it with a short name or a link on the way resolved.
    const checkout = vi.mocked(linkInstalledDependencies).mock.calls[0]?.[0].checkoutRoot ?? ""
    left.push(checkout)
    expect(await linkedWorktrees(workspace.root)).toHaveLength(1)
    expect(existsSync(join(checkout, "node_modules/left/package.json"))).toBe(true)
    const [said = ""] = warnings.filter((line) => line.includes("EBUSY"))
    expect(said).toContain(join(checkout, "node_modules"))
    expect(said).toContain(`git worktree remove --force "${checkout}"`)
  })

  it("leaves it on a fatal signal too", async () => {
    await commitWithLsp(true)
    const { linkInstalledDependencies: link } = await vi.importActual<
      typeof import("../src/git/installed-dependencies")
    >("../src/git/installed-dependencies")
    let linkedAfterSignal: boolean | null = null
    vi.mocked(linkInstalledDependencies).mockImplementationOnce(async (linking) => {
      await link(linking)
      busyOnce()
      process.emit("SIGINT")
      linkedAfterSignal = existsSync(join(linking.checkoutRoot, "node_modules/left"))
    })
    const survive = (): void => {}
    process.on("SIGINT", survive)

    try {
      await diffOfUnchangedCode()
    } finally {
      process.off("SIGINT", survive)
    }

    expect(linkedAfterSignal).toBe(true)
    expect(written.toStderr).toEqual([expect.stringContaining("EBUSY")])
    expect(await linkedWorktrees(workspace.root)).toEqual([])
  })
})
