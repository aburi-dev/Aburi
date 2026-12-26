import { chmod, mkdir, rm, symlink, writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  errorFrom,
  linkDirectory,
  makeGitDirectory,
  makeGitPointer,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { CoreError, type DiscoverOptions, discoverFiles } from "../../src"

const workspace = useScratchWorkspace("scan-discover")

async function discover(
  files: readonly string[],
  options: Omit<DiscoverOptions, "workspaceRoot"> = {},
) {
  for (const file of files) await workspace.writeSource(file, "1")
  return discoverFiles({
    workspaceRoot: workspace.root,
    languageExtensions: [".ts"],
    respectGitignore: false,
    ...options,
  })
}

describe("discoverFiles", () => {
  it("lists every file as a POSIX path relative to the root, sorted", async () => {
    const result = await discover(["src/nested/c.ts", "src/b.ts", "src/a.ts"])

    expect(result.files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.ts", "src/nested/c.ts"])
    expect(result.skipped).toEqual([])
  })

  it.each<[string, string[], Omit<DiscoverOptions, "workspaceRoot">]>([
    [
      "what the core drop patterns name",
      ["node_modules/foo/index.ts", "dist/build.ts", "src/types.d.ts", "src/view.generated.ts"],
      {},
    ],
    ["what config.ignore names", ["src/generated.ts"], { ignore: ["src/generated.ts"] }],
    [
      "what a language plugin's drop patterns name among the files it claims",
      ["src/lib.ts", "_internal/util.ts"],
      { languageDrops: [{ extensions: [".ts"], patterns: ["**/lib.ts", "**/_*/**"] }] },
    ],
    [
      "git's own files: a .git directory at any depth, and a .git file",
      [".git/HEAD", ".git/hooks/pre-commit.ts", "libs/vendored/.git/config", "libs/sub/.git"],
      { languageExtensions: [] },
    ],
    [
      "Yarn's release, SDKs and Plug'n'Play loader",
      [
        ".yarn/releases/yarn-4.5.0.cjs",
        ".yarn/sdks/typescript/lib/tsserver.js",
        ".pnp.cjs",
        ".pnp.loader.mjs",
      ],
      { languageExtensions: [] },
    ],
    [
      "framework caches, VitePress's dependency cache and a virtualenv, which a dot names",
      [
        ".next/server/page.js",
        ".nuxt/dist/server.mjs",
        ".svelte-kit/output/client.js",
        ".output/server/index.mjs",
        "docs/.vitepress/cache/deps/vue.js",
        ".venv/lib/site.py",
      ],
      { languageExtensions: [] },
    ],
    ["files whose extension no plugin claims", ["src/b.py", "README.md"], {}],
  ])("leaves out %s", async (_label, dropped, options) => {
    const result = await discover(["src/keep.ts", ...dropped], options)
    expect(result.files.map((f) => f.path)).toEqual(["src/keep.ts"])
    expect(result.skipped).toEqual([])
  })

  it("lists source under a directory named after what a build, a report or a vendoring tool writes", async () => {
    const files = [
      "build/release.ts",
      "src/build/index.ts",
      "src/coverage/collect.ts",
      "src/out/emit.ts",
      "src/target/triple.ts",
      "src/vendor/index.ts",
    ]
    const result = await discover(files)

    expect(result.files.map((f) => f.path)).toEqual(files)
  })

  it("lists files under a dot directory and files whose name starts with a dot", async () => {
    const result = await discover([
      "src/a.ts",
      ".github/actions/deploy/src/main.ts",
      ".storybook/main.ts",
      "docs/.vitepress/config.ts",
      ".commitlintrc.ts",
    ])

    expect(result.files.map((f) => f.path)).toEqual([
      ".commitlintrc.ts",
      ".github/actions/deploy/src/main.ts",
      ".storybook/main.ts",
      "docs/.vitepress/config.ts",
      "src/a.ts",
    ])
  })

  it("lets every drop glob's * and ** match a name that starts with a dot", async () => {
    const result = await discover(
      [
        ".storybook/main.ts",
        ".storybook/env.d.ts",
        ".github/actions/deploy/dist/index.ts",
        "docs/.vitepress/config.ts",
        ".config/legacy/a.ts",
        ".config/setup.ts",
      ],
      {
        ignore: ["docs/**", "*/setup.ts"],
        languageDrops: [{ extensions: [".ts"], patterns: ["**/legacy/**"] }],
      },
    )

    expect(result.files.map((f) => f.path)).toEqual([".storybook/main.ts"])
  })

  it("leaves another language's files where a language's drop patterns name their directory", async () => {
    const result = await discover(
      [
        "src/index.ts",
        "src/_internal/util.ts",
        "src/__tests__/index.test.ts",
        ".storybook/main.ts",
        "py/_private/mod.py",
        "srv/srv.go",
        "srv/_old/srv.go",
        "srv/.hidden/srv.go",
        "srv/testdata/case.go",
        "srv/testdata/case.ts",
        "srv/_skip.go",
      ],
      {
        languageExtensions: [".ts", ".py", ".go"],
        languageDrops: [
          {
            extensions: [".go"],
            patterns: ["**/testdata/**", "**/_*.go", "**/.*.go", "**/_*/**", "**/.*/**"],
          },
        ],
      },
    )

    expect(result.files.map((f) => f.path)).toEqual([
      ".storybook/main.ts",
      "py/_private/mod.py",
      "src/__tests__/index.test.ts",
      "src/_internal/util.ts",
      "src/index.ts",
      "srv/srv.go",
      "srv/testdata/case.ts",
    ])
  })

  const PATTERN_TREE = [
    "src/a.ts",
    "legacy/b.ts",
    "legacy/deep/c.ts",
    "gen/d.ts",
    "gen/sub/e.ts",
    "gen/sub/deep/f.ts",
    "srv/_old/g.ts",
    "srv/_h.ts",
    "srv/.cache/i.ts",
    ".storybook/j.ts",
    "keep/k.ts",
    "!odd/l.ts",
  ]

  it.each<[string[], string[]]>([
    [["legacy"], ["legacy/b.ts", "legacy/deep/c.ts"]],
    [["gen/*"], ["gen/d.ts", "gen/sub/e.ts", "gen/sub/deep/f.ts"]],
    [["**/_*"], ["srv/_h.ts", "srv/_old/g.ts"]],
    [["**/.*/**"], [".storybook/j.ts", "srv/.cache/i.ts"]],
    [["!keep/**"], []],
    [
      ["legacy", "!legacy/b.ts"],
      ["legacy/b.ts", "legacy/deep/c.ts"],
    ],
    [["/legacy"], ["legacy/b.ts", "legacy/deep/c.ts"]],
    [["/gen/*"], ["gen/d.ts", "gen/sub/e.ts", "gen/sub/deep/f.ts"]],
    [["/deep", "/"], []],
    [["/!odd"], ["!odd/l.ts"]],
    [["/!(src)/**"], PATTERN_TREE.filter((file) => file !== "src/a.ts")],
    [["!(src)/**", "/legacy"], PATTERN_TREE.filter((file) => file !== "src/a.ts")],
  ])(
    "leaves out the same files under %j whether config.ignore or a language claiming them holds it",
    async (patterns, dropped) => {
      const kept = PATTERN_TREE.filter((file) => !dropped.includes(file)).sort()

      const ignored = await discover(PATTERN_TREE, { ignore: patterns })
      const byLanguage = await discover(PATTERN_TREE, {
        languageDrops: [{ extensions: [".ts"], patterns }],
      })

      expect(ignored.files.map((f) => f.path)).toEqual(kept)
      expect(byLanguage.files.map((f) => f.path)).toEqual(kept)
    },
  )

  it.each<[string, (root: string) => string[], string[]]>([
    ["a directory of the workspace", (root) => [`${root}/legacy`, `${root}/!odd/**`], ["src/a.ts"]],
    ["the workspace itself", (root) => [`${root}/**`], ["!odd/l.ts", "legacy/b.ts", "src/a.ts"]],
  ])("reads an ignore entry that is the absolute path of %s", async (_, ignore, kept) => {
    const root = workspace.root.replaceAll("\\", "/")

    const result = await discover(["legacy/b.ts", "src/a.ts", "!odd/l.ts"], {
      ignore: ignore(root),
    })

    expect(result.files.map((f) => f.path)).toEqual(kept)
  })

  it("reads an ignore entry that opens with a slash in a workspace inside another repository", async () => {
    await makeGitDirectory(join(workspace.root, ".git"))
    for (const file of ["src/a.ts", "fixtures/b.ts"]) {
      await workspace.writeSource(`nested/${file}`, "1")
    }

    const result = await discoverFiles({
      workspaceRoot: join(workspace.root, "nested"),
      languageExtensions: [".ts"],
      ignore: ["/fixtures/**"],
    })

    expect(result.files.map((f) => f.path)).toEqual(["src/a.ts"])
  })

  it("finds a package.json under a directory only a language's drop patterns name", async () => {
    const result = await discover(["tools/_scripts/package.json", "tools/_scripts/run.ts"], {
      languageExtensions: [".ts", ".go"],
      languageDrops: [{ extensions: [".go"], patterns: ["**/_*/**"] }],
    })

    expect(result.packageManifests.map((manifest) => manifest.fsPath)).toEqual([
      "tools/_scripts/package.json",
    ])
    expect(result.files.map((f) => f.path)).toEqual(["tools/_scripts/run.ts"])
  })

  it("lists the files that decide what an import leads to, whatever their extension", async () => {
    const project = [
      "apps/web/jsconfig.json",
      "apps/web/package.json",
      "apps/web/tsconfig.build.json",
      "package.json",
      "pnpm-lock.yaml",
      "tsconfig.json",
    ]
    const result = await discover(
      [...project, "node_modules/x/package.json", "notes/tsconfig.md", "src/a.ts", "turbo.json"],
      { languageExtensions: [".ts"] },
    )

    expect(result.projectFiles).toEqual(project)
  })

  it("takes every extension when no language narrows them", async () => {
    const result = await discover(["src/a.ts", "src/b.md"], { languageExtensions: [] })
    expect(result.files.map((f) => f.path)).toEqual(["src/a.ts", "src/b.md"])
  })

  it("skips a file over maxFileSizeBytes, stating its size against the cap", async () => {
    await workspace.writeSource("src/huge.ts", "x".repeat(2048))
    const result = await discover(["src/small.ts"], { maxFileSizeBytes: 1024 })

    expect(result.files.map((f) => f.path)).toEqual(["src/small.ts"])
    expect(result.skipped).toEqual([
      { path: "src/huge.ts", reason: "over-size", detail: "2048 > 1024" },
    ])
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "ends the run with the operating system's own error when a stat fails for the machine's reasons",
    async () => {
      await workspace.writeSource("src/sealed/a.ts", "1")
      const sealed = join(workspace.root, "src", "sealed")
      await chmod(sealed, 0o444)
      try {
        const error = await errorFrom(Error, () => discover(["src/plain.ts"]))
        expect((error as { code?: string }).code).toBe("EACCES")
        expect(error.message).toContain(join(sealed, "a.ts"))
      } finally {
        await chmod(sealed, 0o755)
      }
    },
  )
})

describe("discoverFiles — a directory the caller passes over for what it holds", () => {
  it("lists none of its files at any depth, and is not asked of the root or another checkout", async () => {
    await makeGitDirectory(join(workspace.root, "vendored", ".git"))
    const asked: string[] = []
    const result = await discover(
      [
        "marker.ts",
        "src/a.ts",
        "out-of-the-way/site/marker.ts",
        "out-of-the-way/site/data/b.ts",
        "vendored/c.ts",
      ],
      {
        passesOverDirectory: async (directory, names) => {
          asked.push(directory)
          return names.includes("marker.ts")
        },
      },
    )

    expect(result.files.map((file) => file.path)).toEqual(["marker.ts", "src/a.ts"])
    expect(asked.toSorted()).toEqual(
      ["out-of-the-way", "out-of-the-way/site", "src"].map((path) => join(workspace.root, path)),
    )
  })

  it("ends the run naming the directory it could not be told of, and the reason", async () => {
    const reason = new TypeError("names.at is not a function")

    const error = await errorFrom(CoreError, () =>
      discover(["src/a.ts"], { passesOverDirectory: () => Promise.reject(reason) }),
    )

    const directory = join(workspace.root, "src")
    expect(error).toMatchObject({
      code: "scan-directory-unreadable",
      value: directory,
      cause: reason,
    })
    expect(error.message).toBe(
      `Whether to pass over directory "${directory}" could not be told: names.at is not a function`,
    )
  })
})

describe("discoverFiles — another checkout below the root", () => {
  it.each<[string, string, (store: string) => Promise<void>]>([
    [
      "a linked worktree in a dot directory",
      ".claude/worktrees/feat",
      (store) => makeGitPointer(store, join(workspace.root, ".git/worktrees/feat")),
    ],
    ["a linked worktree", "worktrees/feat", (store) => makeGitPointer(store, "../../.git/wt/feat")],
    ["a submodule", "libs/sub", (store) => makeGitPointer(store, "../../.git/modules/sub")],
    ["a nested repository", "libs/vendored", makeGitDirectory],
  ])("lists none of the files of %s", async (_label, checkout, makeStore) => {
    await makeStore(join(workspace.root, checkout, ".git"))
    const result = await discover(["src/keep.ts", `${checkout}/src/one.ts`])
    expect(result.files.map((f) => f.path)).toEqual(["src/keep.ts"])
  })

  it.each<[string, (store: string) => Promise<void>]>([
    ["a .git file that is not a gitdir: pointer", (store) => writeFile(store, "")],
    ["a gitdir: pointer to nothing", (store) => writeFile(store, "gitdir: /nonexistent/.git/wt\n")],
    ["an empty .git directory", (store) => mkdir(store)],
    [
      "a .git directory with HEAD and no objects/",
      async (store) => {
        await makeGitDirectory(store)
        await rm(join(store, "objects"), { recursive: true })
      },
    ],
  ])("lists the files beside %s, as git does", async (_label, makeStore) => {
    await workspace.writeSource("libs/plain/a.ts", "1")
    await makeStore(join(workspace.root, "libs", "plain", ".git"))
    const result = await discover(["src/keep.ts"])
    expect(result.files.map((f) => f.path)).toEqual(["libs/plain/a.ts", "src/keep.ts"])
  })

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "ends the run naming the directory whose .git file cannot be read",
    async () => {
      await workspace.writeSource("libs/sealed/a.ts", "1")
      const store = join(workspace.root, "libs", "sealed", ".git")
      await workspace.writeSource("libs/sealed/.git", "gitdir: ../../.git/modules/sealed\n")
      await chmod(store, 0o000)
      try {
        const error = await errorFrom(CoreError, () => discover(["src/keep.ts"]))
        expect(error).toMatchObject({
          code: "scan-directory-unreadable",
          value: join(workspace.root, "libs", "sealed"),
        })
        expect(error.message).toContain("EACCES")
      } finally {
        await chmod(store, 0o644)
      }
    },
  )

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "ends the run naming the directory whose git directory's HEAD cannot be read",
    async () => {
      await workspace.writeSource("libs/vendored/a.ts", "1")
      const store = join(workspace.root, "libs", "vendored", ".git")
      await makeGitDirectory(store)
      await chmod(join(store, "HEAD"), 0o000)
      try {
        const error = await errorFrom(CoreError, () => discover(["src/keep.ts"]))
        expect(error).toMatchObject({
          code: "scan-directory-unreadable",
          value: join(workspace.root, "libs", "vendored"),
        })
        expect(error.message).toContain("The .git in")
        expect(error.message).toContain("EACCES")
      } finally {
        await chmod(join(store, "HEAD"), 0o644)
      }
    },
  )
})

describe("discoverFiles — symlinks are not followed", () => {
  const outside = useScratchWorkspace("scan-discover-outside")

  async function discoverAmongLinks(placeLinks: () => Promise<void>): Promise<string[]> {
    // Without a file behind it, a link out of the workspace adds nothing even when followed.
    await outside.writeSource("o.ts", "1")
    await workspace.writeSource("src/a.ts", "1")
    await placeLinks()
    const result = await discover([])
    expect(result.skipped).toEqual([])
    return result.files.map((f) => f.path)
  }

  it("does not walk through a link to a directory, in the workspace, out of it or back up", async () => {
    const files = await discoverAmongLinks(async () => {
      await linkDirectory(join(workspace.root, "src"), join(workspace.root, "shared"))
      await linkDirectory(outside.root, join(workspace.root, "src", "ext"))
      await linkDirectory(workspace.root, join(workspace.root, "src", "loop"))
    })

    expect(files).toEqual(["src/a.ts"])
  })

  // Creating a link to a file on Windows needs a privilege an ordinary test run does not have.
  it.skipIf(process.platform === "win32")("does not list a link to a file", async () => {
    const files = await discoverAmongLinks(async () => {
      await symlink("a.ts", join(workspace.root, "src", "b.ts"))
      await symlink(join(outside.root, "o.ts"), join(workspace.root, "src", "o.ts"))
      await symlink("nowhere.ts", join(workspace.root, "src", "dangling.ts"))
    })

    expect(files).toEqual(["src/a.ts"])
  })

  it("walks a workspace root that is itself reached through a link", async () => {
    await workspace.writeSource("src/a.ts", "1")
    const linkedRoot = join(outside.root, "workspace")
    await linkDirectory(workspace.root, linkedRoot)

    const result = await discoverFiles({
      workspaceRoot: linkedRoot,
      languageExtensions: [".ts"],
      respectGitignore: false,
    })

    expect(result.files.map((f) => f.path)).toEqual(["src/a.ts"])
  })
})
