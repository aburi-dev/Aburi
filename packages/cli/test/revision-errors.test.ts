import { mkdir } from "node:fs/promises"
import { join, sep } from "node:path"
import { linkDirectory, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { type CheckedOutRevision, thrownByRevision } from "../src/commands/revision-errors"

const scratch = useScratchWorkspace("revision-errors")

const PREFIX = 'base ref "main" (1a2b3c4): '

/** The worktree as `aburi diff` spells it, through a link, and the directory behind that link. */
let linked: string
let real: string

beforeEach(async () => {
  real = join(scratch.root, "real", "repo")
  await mkdir(real, { recursive: true })
  await linkDirectory(join(scratch.root, "real"), join(scratch.root, "linked"))
  linked = join(scratch.root, "linked", "repo")
})

function revision(commit: string | null = "1a2b3c4"): CheckedOutRevision {
  return { label: 'base ref "main"', ref: "main", commit, worktree: linked }
}

function messageOf(thrown: unknown): string {
  return thrown instanceof Error ? thrown.message : String(thrown)
}

describe("thrownByRevision", () => {
  it.each<[string, () => string, () => string]>([
    [
      "the worktree as it was given",
      () => `Failed at ${join(linked, "packages", "a", "package.json")}: bad`,
      () => "Failed at main:packages/a/package.json: bad",
    ],
    [
      "the directory behind its link",
      () => `Failed at ${join(real, "packages", "a", "package.json")}: bad`,
      () => "Failed at main:packages/a/package.json: bad",
    ],
    [
      "a directory whose name holds brackets",
      () => `Failed at ${join(real, "app", "(marketing)", "page.tsx")}`,
      () => "Failed at main:app/(marketing)/page.tsx",
    ],
    [
      "a directory whose name holds a space, inside quotes",
      () => `open '${join(real, "my dir", "x.json")}'`,
      () => "open 'main:my dir/x.json'",
    ],
    [
      "a path followed by prose and a path outside the worktree",
      () => `${join(real, "a.json")} and ${join(scratch.root, "other", "b.json")}`,
      () => `main:a.json and ${join(scratch.root, "other", "b.json")}`,
    ],
    [
      "the long-path prefix",
      () => `Failed at \\\\?\\${join(real, "a.json")}`,
      () => "Failed at main:a.json",
    ],
    ["the worktree itself", () => `Cannot scan ${linked}.`, () => "Cannot scan main:."],
  ])("writes a path through %s as <ref>:<path>", (_, message, said) => {
    const thrown = thrownByRevision(new Error(message()), revision())

    expect(messageOf(thrown)).toBe(`${PREFIX}${said()}`)
  })

  it.runIf(sep === "\\")("writes a Windows path spelled in other letter case or slashes", () => {
    const upper = join(real, "a.json").toUpperCase()
    const slashed = join(real, "b.json").replaceAll("\\", "/")
    const thrown = thrownByRevision(new Error(`${upper}, ${slashed}`), revision())

    expect(messageOf(thrown)).toBe(`${PREFIX}main:A.JSON, main:b.json`)
  })

  it("keeps the error's class, fields and causes, saying the paths in each", () => {
    class ScanFault extends Error {
      readonly violations = ["one"]
    }
    const cause = new Error(`refusing ${join(real, "base.marker")}`)
    const error = new ScanFault(`init failed at ${join(real, "a.json")}`, { cause })

    const thrown = thrownByRevision(error, revision())

    expect(thrown).toBe(error)
    expect(error).toBeInstanceOf(ScanFault)
    expect(error.violations).toEqual(["one"])
    expect(error.message).toBe(`${PREFIX}init failed at main:a.json`)
    expect(error.stack?.split("\n")[0]).toBe(`Error: ${PREFIX}init failed at main:a.json`)
    expect(cause.message).toBe("refusing main:base.marker")
  })

  it("says a thrown value that is no error under the label, and no commit when the ref spells it", () => {
    const thrown = thrownByRevision(`gave up at ${join(real, "a.json")}`, revision(null))

    expect(thrown).toBe('base ref "main": gave up at main:a.json')
  })
})
