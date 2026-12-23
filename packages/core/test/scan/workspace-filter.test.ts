import { join } from "node:path"
import { initRepository, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { discoverFiles, type WorkspaceFilterOptions, workspaceFilter } from "../../src"

const workspace = useScratchWorkspace("workspace-filter")

const TREE = [
  "src/a.ts",
  "src/gen/b.ts",
  "src/types.d.ts",
  "src/view.generated.ts",
  "legacy/c.ts",
  "scripts/build.ts",
  "scripts/tool.go",
  "dist/bundle.ts",
  "packages/app/dist/out.ts",
  "packages/app/src/d.ts",
  "node_modules/lib/index.ts",
  ".git/HEAD",
  "libs/vendored/.git/config",
  ".cache/e.ts",
  ".cache/x.go",
  "logs/today.log",
  "README.md",
]

describe("workspaceFilter", () => {
  it.each<[string, Omit<WorkspaceFilterOptions, "workspaceRoot">]>([
    ["the core drop patterns alone", { respectGitignore: false }],
    [
      "config ignore entries, a directory named bare among them",
      {
        respectGitignore: false,
        ignore: ["legacy", "src/gen/**", "!scripts/**"],
      },
    ],
    [
      "an entry whose star drops a directory with what lies below it",
      {
        respectGitignore: false,
        ignore: ["src/*"],
      },
    ],
    [
      "a language plugin's drop patterns, which name only the files it claims",
      {
        respectGitignore: false,
        languageDrops: [{ extensions: [".ts"], patterns: ["**/scripts/**", "**/.*/**"] }],
      },
    ],
    [
      "a language plugin's drop patterns ending in a star, which name what lies below too",
      {
        respectGitignore: false,
        languageDrops: [{ extensions: [".ts"], patterns: ["src/*", "**/.*"] }],
      },
    ],
    [
      "another language's drop patterns over the same directories",
      {
        respectGitignore: false,
        languageDrops: [{ extensions: [".go"], patterns: ["**/scripts/**", "**/.*/**"] }],
      },
    ],
    ["the .gitignore files, respected", { respectGitignore: true }],
  ])("excludes exactly the files the walk leaves out, under %s", async (_, options) => {
    for (const file of TREE) await workspace.writeSource(file, "1")
    await workspace.writeSource(".gitignore", ".cache/\n*.log\n")
    await initRepository(join(workspace.root, "modules/checkout"))
    await workspace.writeSource("modules/checkout/e.ts", "1")

    const discovered = await discoverFiles({
      workspaceRoot: workspace.root,
      languageExtensions: [],
      ...options,
    })
    const filter = workspaceFilter({ workspaceRoot: workspace.root, ...options })

    const read = new Set<string>(discovered.files.map((file) => file.path))
    const asked = [...TREE, "modules/checkout/e.ts"]
    const kept: string[] = []
    for (const file of asked) if (!(await filter.excludes(file))) kept.push(file)
    expect(kept.sort()).toEqual(asked.filter((file) => read.has(file)).sort())
  })

  it("passes over a directory the walk prunes, a .git directory at any depth, and what lies below each", () => {
    const filter = workspaceFilter({
      workspaceRoot: workspace.root,
      ignore: ["legacy"],
      respectGitignore: false,
    })

    expect(
      [
        "node_modules",
        "packages/app/dist",
        "legacy",
        "legacy/x/y.ts",
        ".git",
        "libs/a/.git/refs",
      ].map((path) => filter.passesOver(path)),
    ).toEqual([true, true, true, true, true, true])
    expect(
      ["src", "packages/app/src", "legacy.ts", ".github"].map((path) => filter.passesOver(path)),
    ).toEqual([false, false, false, false])
  })

  it("passes over a directory below the root that is a checkout of its own, as it stands at each ask", async () => {
    await workspace.writeSource("sub/x.ts", "1")
    const filter = workspaceFilter({ workspaceRoot: workspace.root, respectGitignore: false })
    expect(filter.passesOver("sub/x.ts")).toBe(false)

    await initRepository(join(workspace.root, "sub"))

    expect(["sub", "sub/x.ts"].map((path) => filter.passesOver(path))).toEqual([true, true])
  })

  it("reads a .gitignore as the first path below it is asked about", async () => {
    await workspace.writeSource("src/a.ts", "1")
    const filter = workspaceFilter({ workspaceRoot: workspace.root, respectGitignore: true })
    await workspace.writeSource(".gitignore", "src/\n")

    expect(filter.passesOver("src/a.ts")).toBe(false)
    expect(await filter.excludes("src/a.ts")).toBe(true)
  })
})
