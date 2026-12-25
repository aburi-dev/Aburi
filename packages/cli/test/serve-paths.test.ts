import { existsSync } from "node:fs"
import { mkdir, realpath, symlink } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { GRAPH_VIEWER_SCRIPT } from "@aburi/graph-view"
import { commitAll, git, initRepository, makeIR, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { GRAPH_DIRNAME } from "../src"
import { writeGraphView } from "../src/commands/graph"
import { defaultGitRunner } from "../src/git/runner"
import { WorkspacePaths } from "../src/serve/paths"
import { type WatchedWorkspace, watchedWorkspace } from "../src/serve/watched"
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

describe("WorkspacePaths — a file whose name the disk holds decomposed", () => {
  const COMPOSED = "src/caf\u00e9/\u00e9t\u00e9.ts"
  const DECOMPOSED = COMPOSED.normalize("NFD")

  it.each([
    ["decomposed", DECOMPOSED],
    ["composed", COMPOSED],
  ])("names a file the client has not by its name on disk, %s", async (_, onDisk) => {
    const root = await realpath(workspace.root)
    await writeFileAt(root, onDisk, "")
    expect(new WorkspacePaths(root).uriOf(COMPOSED)).toBe(uriAt(root, onDisk))
  })

  it("keeps the client's name for a file only where the disk finds the file by it", async () => {
    const root = await realpath(workspace.root)
    await writeFileAt(root, DECOMPOSED, "")
    const found = existsSync(join(root, COMPOSED)) ? COMPOSED : DECOMPOSED
    const paths = new WorkspacePaths(root)
    paths.fileOf(uriAt(root, COMPOSED))
    expect(paths.uriOf(COMPOSED)).toBe(uriAt(root, found))
  })

  it.each([
    ["asks about", (paths: WorkspacePaths, uri: string) => paths.fileOf(uri)],
    ["reports a change to", (paths: WorkspacePaths, uri: string) => paths.physicalPathOf(uri)],
  ])(
    "names it as the client last did when it %s the file, where both names exist",
    async (_, names) => {
      const root = await realpath(workspace.root)
      await writeFileAt(root, COMPOSED, "")
      await writeFileAt(root, DECOMPOSED, "")
      const paths = new WorkspacePaths(root)
      names(paths, uriAt(root, DECOMPOSED))
      expect(paths.uriOf(COMPOSED)).toBe(uriAt(root, DECOMPOSED))
      names(paths, uriAt(root, COMPOSED))
      expect(paths.uriOf(COMPOSED)).toBe(uriAt(root, COMPOSED))
    },
  )

  it("names a file the disk does not hold as the IR does", () => {
    expect(new WorkspacePaths(workspace.root).uriOf(COMPOSED)).toBe(uriAt(workspace.root, COMPOSED))
  })
})

/** A repository at `ws/` with one commit, and the watched workspace of `root` in it. */
async function watchedRepository(
  config: object = {},
  at = "",
): Promise<{ root: string; watched: WatchedWorkspace }> {
  const repository = join(workspace.root, "ws")
  const root = join(repository, at)
  await initRepository(repository)
  await writeFileAt(root, "aburi.json", JSON.stringify(config))
  await writeFileAt(root, "src/a.ts", "export const a = 1\n")
  await writeFileAt(root, ".gitignore", "dist/\n")
  await commitAll(repository)
  const canonical = await realpath(root)
  return {
    root: canonical,
    watched: await watchedWorkspace({
      cwd: root,
      root: canonical,
      shape: {},
      git: defaultGitRunner,
    }),
  }
}

describe("watchedWorkspace — which reported changes start a scan", () => {
  it.each([
    ["a source file", ["src", "a.ts"], true],
    ["the config", ["aburi.json"], true],
    ["HEAD, which a checkout rewrites", [".git", "HEAD"], true],
    ["a branch, which a commit moves", [".git", "refs", "heads", "main"], true],
    ["the packed refs", [".git", "packed-refs"], true],
    [
      "a remote-tracking ref, which a fetch moves",
      [".git", "refs", "remotes", "origin", "main"],
      true,
    ],
    ["the git index", [".git", "index"], false],
    ["another worktree's HEAD", [".git", "worktrees", "base", "HEAD"], false],
    ["what a fetch fetched", [".git", "FETCH_HEAD"], false],
    ["a ref's log", [".git", "logs", "refs", "heads", "main"], false],
    ["a dependency", ["node_modules", "x", "index.js"], false],
    ["a package's dependency", ["packages", "a", "node_modules", "x", "index.js"], false],
    ["a nested repository's HEAD", ["vendor", "lib", ".git", "HEAD"], false],
    ["a gitignored build output", ["dist", "out.js"], false],
    ["the extraction cache the scans write", [".aburi", "cache", "extraction", "x.json"], false],
    ["a file outside the workspace", ["..", "elsewhere.ts"], false],
  ])("%s → %s", async (_, segments, expected) => {
    const { root, watched } = await watchedRepository()
    expect(await watched.changesTheAnswers([join(root, ...segments)])).toBe(expected)
  })

  it("starts one scan for a batch where any change reaches the answers", async () => {
    const { root, watched } = await watchedRepository()
    expect(
      await watched.changesTheAnswers([join(root, "dist", "out.js"), join(root, "src", "a.ts")]),
    ).toBe(true)
  })

  it("reads the config's ignore and output directory as the next scan does", async () => {
    const { root, watched } = await watchedRepository({
      ignore: ["generated/**"],
      output: { dir: "." },
    })
    expect(await watched.changesTheAnswers([join(root, "generated", "x.ts")])).toBe(false)
    expect(await watched.changesTheAnswers([join(root, "cache", "extraction", "x.json")])).toBe(
      false,
    )
    expect(await watched.changesTheAnswers([join(root, "src", "a.ts")])).toBe(true)
  })

  it("reads a graph view Aburi wrote, and one being written, as what the scans write", async () => {
    const { root, watched } = await watchedRepository({ output: { dir: "." } })
    const view = join(root, GRAPH_DIRNAME, GRAPH_VIEWER_SCRIPT)
    const staged = join(root, `.${GRAPH_DIRNAME}.next.partial`, GRAPH_VIEWER_SCRIPT)
    expect(await watched.changesTheAnswers([view, staged])).toBe(false)

    await writeGraphView("scan", root, { ir: makeIR(), diff: null }, () => {})
    expect(await watched.changesTheAnswers([view, staged])).toBe(false)
  })

  it("reads a graph/ of the workspace's own as its source", async () => {
    const { root, watched } = await watchedRepository({ output: { dir: "." } })
    await writeFileAt(root, "graph/my-source.ts", "export const mine = 1\n")
    expect(await watched.changesTheAnswers([join(root, "graph", "my-source.ts")])).toBe(true)
  })

  it("reads a .gitignore as it stands when the change is reported", async () => {
    const { root, watched } = await watchedRepository()
    await writeFileAt(root, ".gitignore", "dist/\nsrc/a.ts\n")
    expect(await watched.changesTheAnswers([join(root, "src", "a.ts")])).toBe(false)
  })

  it("watches no git directory beyond a workspace root that holds it", async () => {
    const { watched } = await watchedRepository()
    expect(watched.refWatchers).toEqual([])
  })

  it("watches the refs of a repository above a workspace in a subdirectory", async () => {
    const { root, watched } = await watchedRepository({}, "app")
    const gitDirectory = join(root, "..", ".git")
    expect(watched.refWatchers).toEqual([
      { directory: gitDirectory, pattern: "{HEAD,packed-refs,refs/**}" },
    ])
    expect(await watched.changesTheAnswers([join(gitDirectory, "refs", "heads", "main")])).toBe(
      true,
    )
  })

  it("watches a linked worktree's own HEAD and the refs it shares with the repository", async () => {
    const { root: main } = await watchedRepository()
    const linked = join(workspace.root, "linked")
    await git(["worktree", "add", "-q", "-b", "side", linked], main)
    const root = await realpath(linked)
    const watched = await watchedWorkspace({ cwd: linked, root, shape: {}, git: defaultGitRunner })
    const own = join(main, ".git", "worktrees", "linked")
    const common = join(main, ".git")
    expect(watched.refWatchers).toEqual([
      { directory: own, pattern: "{HEAD,refs/**}" },
      { directory: common, pattern: "{packed-refs,refs/**}" },
    ])
    expect(await watched.changesTheAnswers([join(own, "HEAD")])).toBe(true)
    expect(await watched.changesTheAnswers([join(common, "refs", "heads", "side")])).toBe(true)
    expect(await watched.changesTheAnswers([join(common, "HEAD")])).toBe(false)
    expect(await watched.changesTheAnswers([join(root, "src", "a.ts")])).toBe(true)
  })

  it("sees a repository made after it started", async () => {
    const plain = join(workspace.root, "plain")
    await mkdir(plain)
    const root = await realpath(plain)
    const watched = await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner })
    expect(await watched.changesTheAnswers([join(root, ".git", "HEAD")])).toBe(true)
    expect(await watched.changesTheAnswers([join(root, ".git", "index")])).toBe(false)
  })
})
