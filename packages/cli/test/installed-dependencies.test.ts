import { existsSync, readdirSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs"
import { mkdir, symlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import { linkDirectory, useScratchWorkspace } from "@aburi/test-support"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  linkInstalledDependencies,
  unlinkInstalledDependencies,
} from "../src/git/installed-dependencies"

vi.mock("node:fs", { spy: true })
vi.mock("node:fs/promises", { spy: true })

const workspace = useScratchWorkspace("installed-dependencies")

const at = (path: string): string => join(workspace.root, path)

beforeEach(async () => {
  await mkdir(at("working"))
  await mkdir(at("checkout"))
})

afterEach(() => {
  vi.resetAllMocks()
})

async function installLink(target: string, path: string): Promise<void> {
  await mkdir(dirname(at(path)), { recursive: true })
  await linkDirectory(at(target), at(path))
}

/** Links `checkout`'s dependencies from `working`'s, and answers with the directories made. */
async function linkCheckout(manifests: readonly string[]): Promise<string[]> {
  const made: string[] = []
  const listing = manifests.map((path) => `100644 aaa 0\t${path}\0`).join("")
  await linkInstalledDependencies({
    checkoutRoot: at("checkout"),
    checkoutListing: listing,
    installedRoot: at("working"),
    made: (directory) => made.push(directory),
  })
  return made
}

const refused = (code: string): Error => Object.assign(new Error(code), { code })

const leadsTo = (path: string): string => realpathSync(at(path))

describe("linkInstalledDependencies", () => {
  it("links what is installed beside each tracked manifest, scoped packages one by one", async () => {
    await workspace.writeSources({
      "working/node_modules/left/package.json": ["{}"],
      "working/node_modules/@scope/right/package.json": ["{}"],
      "working/node_modules/.package-lock.json": ["{}"],
      "working/packages/app/node_modules/.store/up@1/package.json": ["{}"],
      "working/untracked/node_modules/other/package.json": ["{}"],
      "checkout/packages/app/package.json": ["{}"],
    })
    await installLink(
      "working/packages/app/node_modules/.store/up@1",
      "working/packages/app/node_modules/up",
    )

    const made = await linkCheckout(["package.json", "packages/app/package.json", "src/a.ts"])

    expect(made).toEqual([
      at("checkout/node_modules"),
      join(at("checkout/packages/app"), "node_modules"),
    ])
    expect(readdirSync(at("checkout/node_modules")).sort()).toEqual(["@scope", "left"])
    expect(leadsTo("checkout/node_modules/left")).toBe(at("working/node_modules/left"))
    expect(leadsTo("checkout/node_modules/@scope/right")).toBe(
      at("working/node_modules/@scope/right"),
    )
    expect(leadsTo("checkout/packages/app/node_modules/up")).toBe(
      at("working/packages/app/node_modules/.store/up@1"),
    )
  })

  it.each([
    ["its sources", { types: "./src/index.ts" }, "checkout"],
    ["a main module", { main: "index.js" }, "checkout"],
    ["no entry", {}, "checkout"],
    ["a build", { types: "./dist/index.d.ts" }, "working"],
    ["a build for its modules", { main: "dist/index.js" }, "working"],
    [
      "its sources for types and a build to run",
      { exports: { ".": { types: "./src/index.ts", import: "./dist/index.js" } } },
      "checkout",
    ],
    [
      "a build for types and its sources under a condition no importer sets",
      { exports: { ".": { source: "./src/index.ts", types: ["./dist/index.d.ts"] } } },
      "working",
    ],
    ["a pattern over a build", { exports: { "./*": "./dist/*/index.js" } }, "working"],
    ["a pattern over its sources", { exports: { "./*": "./src/*.ts" } }, "checkout"],
  ])(
    "links a workspace package whose manifest names %s to the copy that holds it",
    async (_, manifest, copy) => {
      const text = [JSON.stringify(manifest)]
      await workspace.writeSources({
        "working/packages/base/package.json": text,
        "working/packages/base/src/index.ts": ["export {}"],
        "working/packages/base/dist/index.d.ts": ["export {}"],
        "checkout/packages/base/package.json": text,
        "checkout/packages/base/src/index.ts": ["export {}"],
      })
      await installLink("working/packages/base", "working/node_modules/base")

      await linkCheckout(["package.json"])

      expect(leadsTo("checkout/node_modules/base")).toBe(at(`${copy}/packages/base`))
    },
  )

  it("links a workspace package the revision does not hold to the installed copy, and skips a link to nothing", async () => {
    await workspace.writeSources({ "working/packages/later/package.json": ["{}"] })
    await installLink("working/packages/later", "working/node_modules/later")
    await installLink("working/packages/gone", "working/node_modules/gone")

    await linkCheckout(["package.json"])

    expect(readdirSync(at("checkout/node_modules"))).toEqual(["later"])
    expect(leadsTo("checkout/node_modules/later")).toBe(at("working/packages/later"))
  })

  it("leaves dependencies the revision tracks as they were checked out", async () => {
    await workspace.writeSources({
      "working/node_modules/left/package.json": ["{}"],
      "checkout/node_modules/own/package.json": ["{}"],
    })

    expect(await linkCheckout(["package.json"])).toEqual([])

    expect(readdirSync(at("checkout/node_modules"))).toEqual(["own"])
  })

  it("makes no link after it has failed on another", async () => {
    await workspace.writeSources({
      "working/node_modules/first/package.json": ["{}"],
      "working/node_modules/second/package.json": ["{}"],
    })
    vi.mocked(symlink).mockRejectedValueOnce(refused("EPERM"))

    await expect(linkCheckout(["package.json"])).rejects.toThrow("EPERM")

    expect(readdirSync(at("checkout/node_modules"))).toHaveLength(1)
  })
})

describe("unlinkInstalledDependencies", () => {
  it("removes the links and nothing they lead to, and passes over a directory already gone", async () => {
    await workspace.writeSources({
      "working/node_modules/left/package.json": ["{}"],
      "working/node_modules/@scope/right/package.json": ["{}"],
    })
    const [made = ""] = await linkCheckout(["package.json"])

    unlinkInstalledDependencies(made)
    unlinkInstalledDependencies(made)

    expect(existsSync(made)).toBe(false)
    expect(readdirSync(at("working/node_modules")).sort()).toEqual(["@scope", "left"])
    expect(existsSync(at("working/node_modules/left/package.json"))).toBe(true)
    expect(existsSync(at("working/node_modules/@scope/right/package.json"))).toBe(true)
  })

  describe("with a link that cannot be removed", () => {
    const stuck = at.bind(null, "checkout/node_modules/@scope/right")

    /** Has the first `times` attempts to remove the link refused. */
    async function linkStuck(times: number): Promise<string> {
      await workspace.writeSources({
        "working/node_modules/@scope/right/package.json": ["{}"],
        "working/node_modules/left/package.json": ["{}"],
      })
      const [made = ""] = await linkCheckout(["package.json"])
      const actual = await vi.importActual<typeof import("node:fs")>("node:fs")
      let refusals = 0
      vi.mocked(unlinkSync).mockImplementation((path) => {
        if (path === stuck() && refusals++ < times) throw refused("EBUSY")
        actual.unlinkSync(path)
      })
      return made
    }

    it("tries again", async () => {
      const made = await linkStuck(1)

      unlinkInstalledDependencies(made)

      expect(existsSync(made)).toBe(false)
    })

    it("removes every other one, then throws", async () => {
      const made = await linkStuck(Number.POSITIVE_INFINITY)

      expect(() => unlinkInstalledDependencies(made)).toThrow("EBUSY")

      expect(readdirSync(made)).toEqual(["@scope"])
      expect(existsSync(stuck())).toBe(true)
      expect(existsSync(at("working/node_modules/left/package.json"))).toBe(true)
    })
  })

  it("removes a link made while it removes the others", async () => {
    await workspace.writeSources({ "working/node_modules/left/package.json": ["{}"] })
    const [made = ""] = await linkCheckout(["package.json"])
    const actual = await vi.importActual<typeof import("node:fs")>("node:fs")
    vi.mocked(rmdirSync).mockImplementationOnce((path) => {
      symlinkSync(at("working/node_modules/left"), join(made, "late"), "junction")
      actual.rmdirSync(path)
    })

    unlinkInstalledDependencies(made)

    expect(existsSync(made)).toBe(false)
    expect(existsSync(at("working/node_modules/left/package.json"))).toBe(true)
  })
})
