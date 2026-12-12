import { mkdir, symlink } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { WorkspacePaths } from "../src/serve/paths"
import { changesTheAnswers } from "../src/serve/watched"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("serve-paths")

const uriAt = (...segments: string[]): string => pathToFileURL(join(...segments)).href

/** A workspace `real/` holding `src/a.ts`, and `link`, a symlink to it. */
async function linkedWorkspace(): Promise<{ real: string; link: string }> {
  const real = join(workspace.root, "real")
  const link = join(workspace.root, "link")
  await writeFileAt(real, "src/a.ts", "export const a = 1\n")
  await symlink(real, link, "junction")
  return { real, link }
}

describe("WorkspacePaths — the IR path of a client's file URI", () => {
  it.each([
    ["a file in the workspace", ["src", "a.ts"], "src/a.ts"],
    ["the workspace itself", [], null],
    ["a file beside it", ["..", "other.ts"], null],
  ])("reads %s", (_, segments, file) => {
    const root = join(workspace.root, "ws")
    expect(new WorkspacePaths(root).fileOf(uriAt(root, ...segments))).toBe(file)
  })

  it("answers nothing for a document that is not a file", () => {
    expect(new WorkspacePaths(workspace.root).fileOf("untitled:Untitled-1")).toBeNull()
  })

  it("reads a URI that reaches the workspace through a symlink", async () => {
    const { real, link } = await linkedWorkspace()
    const paths = new WorkspacePaths(real)
    expect(paths.fileOf(uriAt(link, "src", "a.ts"))).toBe("src/a.ts")
    expect(paths.uriOf("src/a.ts")).toBe(uriAt(real, "src", "a.ts"))
  })

  it("answers in the client's spelling of a workspace it opened through a symlink", async () => {
    const { real, link } = await linkedWorkspace()
    const paths = new WorkspacePaths(real)
    paths.adoptClientFolders(["untitled:x", uriAt(workspace.root), uriAt(link)])
    expect(paths.uriOf("src/a.ts")).toBe(uriAt(link, "src", "a.ts"))
    expect(paths.fileOf(uriAt(link, "src", "a.ts"))).toBe("src/a.ts")
    expect(paths.fileOf(uriAt(real, "src", "a.ts"))).toBe("src/a.ts")
  })

  it("carries the client's spelling down to a workspace below the folder it opened", async () => {
    const { real, link } = await linkedWorkspace()
    await mkdir(join(real, "pkg"))
    const paths = new WorkspacePaths(join(real, "pkg"))
    paths.adoptClientFolders([uriAt(link)])
    expect(paths.uriOf("a.ts")).toBe(uriAt(link, "pkg", "a.ts"))
  })
})

describe("changesTheAnswers — which file changes start a scan", () => {
  it.each([
    ["a source file", ["src", "a.ts"], true],
    ["the config", ["aburi.json"], true],
    ["HEAD, which a checkout rewrites", [".git", "HEAD"], true],
    ["a branch, which a commit moves", [".git", "refs", "heads", "main"], true],
    ["the packed refs", [".git", "packed-refs"], true],
    ["the git index", [".git", "index"], false],
    ["a linked worktree's HEAD", [".git", "worktrees", "base", "HEAD"], false],
    [
      "a remote-tracking ref, which a fetch moves",
      [".git", "refs", "remotes", "origin", "main"],
      true,
    ],
    ["what a fetch fetched", [".git", "FETCH_HEAD"], false],
    ["a ref's log", [".git", "logs", "refs", "heads", "main"], false],
    ["a dependency", ["node_modules", "x", "index.js"], false],
    ["a package's dependency", ["packages", "a", "node_modules", "x", "index.js"], false],
    ["a nested repository's HEAD", ["vendor", "lib", ".git", "HEAD"], false],
    ["the extraction cache the scans write", [".aburi", "cache", "extraction", "x.json"], false],
    ["a file outside the workspace", ["..", "elsewhere.ts"], false],
  ])("%s → %s", (_, segments, expected) => {
    const root = join(workspace.root, "ws")
    const paths = new WorkspacePaths(root)
    expect(changesTheAnswers(paths, [join(root, ".aburi")], uriAt(root, ...segments))).toBe(
      expected,
    )
  })
})
