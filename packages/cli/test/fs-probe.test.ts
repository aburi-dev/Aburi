import { mkdir } from "node:fs/promises"
import { parse, resolve } from "node:path"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { CliError } from "../src"
import { directoriesUpTo, pathExists, pathKind, within } from "../src/fs-probe"

const workspace = useScratchWorkspace("fs-probe")

beforeEach(async () => {
  await workspace.writeSource("file.txt", "x")
  await mkdir(resolve(workspace.root, "directory"))
})

describe("pathExists and pathKind", () => {
  it.each([
    ["a file", "file.txt", true, "file"],
    ["a directory", "directory", true, "directory"],
    ["nothing", "absent.txt", false, "nothing"],
    ["a path under a file", "file.txt/below", false, "nothing"],
  ] as const)("answer for %s", async (_, rel, exists, kind) => {
    const path = resolve(workspace.root, rel)
    expect(await pathExists(path)).toBe(exists)
    expect(await pathKind(path)).toBe(kind)
  })

  it.each([pathExists, pathKind])(
    "report a probe that failed for any reason but absence, rather than answering absent",
    async (probe) => {
      const path = resolve(workspace.root, "nul\0byte")

      const error = await errorFrom(CliError, () => probe(path))

      expect(error.code).toBe("runtime-error")
      expect(error.message).toContain(`Failed to probe ${path}`)
    },
  )
})

describe("within and directoriesUpTo", () => {
  const { root: filesystemRoot } = parse(resolve("."))
  const at = (...names: string[]) => resolve(filesystemRoot, ...names)

  it.each([
    [
      "a directory below the filesystem root",
      at(),
      at("apps", "api"),
      [at("apps", "api"), at("apps"), at()],
    ],
    [
      "a directory two below another",
      at("w"),
      at("w", "a", "b"),
      [at("w", "a", "b"), at("w", "a"), at("w")],
    ],
    ["the directory itself", at("w"), at("w"), [at("w")]],
    ["the filesystem root itself", at(), at(), [at()]],
  ])("answer for %s", (_, root, path, directories) => {
    expect(within(root, path)).toBe(true)
    expect(directoriesUpTo(root, path)).toEqual(directories)
  })

  it("answer for a directory beside one whose name it starts with", () => {
    expect(within(at("w"), at("wide"))).toBe(false)
    expect(directoriesUpTo(at("w"), at("wide"))).toEqual([at("wide"), at("w")])
  })
})
