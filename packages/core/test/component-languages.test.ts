import { cp } from "node:fs/promises"
import { join } from "node:path"
import { component, linkDirectory, makeGitPointer } from "@aburi/test-support"
import { CORE_FRAMEWORK_DETECTION } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  type DetectComponentsOptions,
  detectComponents,
  languagesInNoComponent,
} from "../src/index"
import { useWorkspaceTree } from "./fixtures/workspace"

const tree = useWorkspaceTree("core-component-languages")

/** A single-project workspace: no manager markers, so the root itself is the one component. */
async function languagesOfRoot(
  options: Pick<
    DetectComponentsOptions,
    "ignore" | "passesOverDirectory" | "languageDrops" | "respectGitignore"
  > = {},
): Promise<readonly string[]> {
  const { components } = await detectComponents({
    workspaceRoot: tree.root,
    frameworkDetection: CORE_FRAMEWORK_DETECTION,
    ...options,
  })
  expect(components).toHaveLength(1)
  return components[0]?.languages ?? []
}

/** The root Component's languages, and whether the census fell back for it. */
async function censusOfRoot(): Promise<[readonly string[], boolean]> {
  const { components, languageFallbacks } = await detectComponents({
    workspaceRoot: tree.root,
    frameworkDetection: CORE_FRAMEWORK_DETECTION,
  })
  expect(components).toHaveLength(1)
  const [component] = components
  if (component === undefined) throw new Error("no Component")
  return [component.languages, languageFallbacks.includes(component.id)]
}

async function languagesById(
  options: { ignore?: readonly string[] } = {},
): Promise<Map<string, readonly string[]>> {
  const { components } = await detectComponents({
    workspaceRoot: tree.root,
    frameworkDetection: CORE_FRAMEWORK_DETECTION,
    ...options,
  })
  return new Map(components.map((c) => [c.id as string, c.languages as readonly string[]]))
}

describe("the language census", () => {
  it.each([
    [9, 12, ["ts"]],
    [10, 12, ["py", "ts"]],
    [10, 200, ["ts"]],
    [11, 200, ["py", "ts"]],
  ])("with %i .py files beside %i .ts files counts %j", async (py, ts, languages) => {
    await tree.writeLanguageFiles("src", ".ts", ts)
    await tree.writeLanguageFiles("scripts", ".py", py)

    expect(await censusOfRoot()).toEqual([languages, false])
  })

  it.each<[string, [string, number][], string[]]>([
    ["the one it holds", [[".py", 3]], ["py"]],
    [
      "every language it holds, the most frequent among them",
      [
        [".ts", 8],
        [".py", 9],
      ],
      ["py", "ts"],
    ],
    [
      "every language it holds, with no plugin for one of them",
      [
        [".ts", 5],
        [".go", 6],
      ],
      ["go", "ts"],
    ],
    [
      "tsx beside ts, whichever has more files",
      [
        [".ts", 1],
        [".tsx", 2],
      ],
      ["ts", "tsx"],
    ],
    ["ts where it holds no file of a language", [], ["ts"]],
  ])(
    "gives a Component too small for the threshold %s, as a fallback",
    async (_label, files, languages) => {
      for (const [extension, count] of files) {
        await tree.writeLanguageFiles(`src${extension}`, extension, count)
      }

      expect(await censusOfRoot()).toEqual([languages, true])
    },
  )

  it.each([
    [".vue", ["ts", "vue"]],
    [".svelte", ["svelte", "ts"]],
  ])("counts %s components beside the modules they import as %j", async (extension, languages) => {
    await tree.writeLanguageFiles("src/components", extension, 12)
    await tree.writeLanguageFiles("src/composables", ".ts", 12)

    expect(await censusOfRoot()).toEqual([languages, false])
  })

  it("reads every extension of a language as that language", async () => {
    await tree.writeLanguageFiles("src", ".mjs", 6)
    await tree.writeLanguageFiles("lib", ".cjs", 6)

    expect(await languagesOfRoot()).toEqual(["js"])
  })
})

describe("detection drops what discovery drops", () => {
  it("does not count a directory only the shared core list names", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("site-packages", ".py")

    expect(await languagesOfRoot()).toEqual(["ts"])
  })

  it.each([
    [["py", "ts"], ".config"],
    [["ts"], ".git"],
    [["ts"], ".yarn"],
  ])("counts %j when the .py files sit in %s", async (languages, directory) => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles(directory, ".py")

    expect(await languagesOfRoot()).toEqual(languages)
  })

  it("does not count a checkout nested below the root", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles(".claude/worktrees/feat", ".py")
    await makeGitPointer(join(tree.root, ".claude/worktrees/feat/.git"), "../../../.git/wt/feat")

    expect(await languagesOfRoot()).toEqual(["ts"])
  })

  it("does not count a directory the caller passes over for what it holds", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("reports/site", ".py")
    await tree.writeSource("reports/site/index.html", "")

    expect(
      await languagesOfRoot({
        passesOverDirectory: async (_directory, names) => names.includes("index.html"),
      }),
    ).toEqual(["ts"])
  })

  it("does not count a tree the workspace git-ignores", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("generated", ".py")
    await tree.writeSource(".gitignore", "generated/\n")

    expect(await languagesOfRoot()).toEqual(["ts"])
  })

  it("honours a nested .gitignore, as discovery does", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("src/vendored", ".py")
    await tree.writeSource("src/.gitignore", "vendored/\n")

    expect(await languagesOfRoot()).toEqual(["ts"])
  })

  it("counts the git-ignored files again when respectGitignore is off", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("generated", ".py")
    await tree.writeSource(".gitignore", "generated/\n")

    expect(await languagesOfRoot({ respectGitignore: false })).toEqual(["py", "ts"])
  })

  it("takes the caller's ignore globs", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("fixtures", ".py")

    expect(await languagesOfRoot({ ignore: ["fixtures/**"] })).toEqual(["ts"])
    expect(await languagesOfRoot({ ignore: ["/fixtures"] })).toEqual(["ts"])
  })

  it("drops a language's files where its own drop patterns name them, and no other language's", async () => {
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("src/_internal", ".py")
    await tree.writeLanguageFiles("srv/_old", ".go")

    expect(
      await languagesOfRoot({ languageDrops: [{ extensions: [".go"], patterns: ["**/_*/**"] }] }),
    ).toEqual(["py", "ts"])
  })

  describe("through a symlink", () => {
    const outside = useWorkspaceTree("core-component-languages-outside")

    it.each<[string[], string, (from: string, to: string) => Promise<void>]>([
      [["ts"], "a link to .py files outside the workspace", linkDirectory],
      [
        ["py", "ts"],
        "a real directory holding the same files",
        (from, to) => cp(from, to, { recursive: true }),
      ],
    ])("counts %j when src/linked is %s", async (languages, _linked, place) => {
      await outside.writeLanguageFiles(".", ".py")
      await tree.writeLanguageFiles("src", ".ts")
      await place(outside.root, join(tree.root, "src", "linked"))

      expect(await languagesOfRoot()).toEqual(languages)
    })
  })

  it("leaves the ts fallback when everything a component holds was excluded", async () => {
    // `Component.languages` is `minItems: 1` on the wire, so detection cannot hand back none.
    await tree.writeLanguageFiles("generated", ".py")
    await tree.writeSource(".gitignore", "generated/\n")

    expect(await languagesOfRoot()).toEqual(["ts"])
  })
})

describe("what the drop decision is relative to", () => {
  it("reads an ignore glob against the workspace root, not each component root", async () => {
    await tree.writePnpmWorkspace("packages/*")
    await tree.writePackage(".", { name: "root", private: true })
    for (const name of ["app", "other"]) {
      await tree.writePackage(`packages/${name}`, { name })
      await tree.writeLanguageFiles(`packages/${name}/src`, ".ts")
      await tree.writeLanguageFiles(`packages/${name}/fixtures`, ".py")
    }

    const byId = await languagesById({ ignore: ["packages/app/fixtures/**"] })

    expect(byId.get("app")).toEqual(["ts"])
    expect(byId.get("other")).toEqual(["py", "ts"])
  })

  it("counts three levels below each root, whichever root, with roots at different depths", async () => {
    await tree.writePnpmWorkspace("packages/*", "packages/app/inner/*")
    await tree.writePackage(".", { name: "root", private: true })
    await tree.writePackage("packages/app", { name: "app" })
    await tree.writeLanguageFiles("packages/app/src", ".ts")
    // Exactly three directories below `packages/app` — the last depth that counts.
    await tree.writeLanguageFiles("packages/app/a/b/c", ".go")
    // Four below it: the first that does not.
    await tree.writeLanguageFiles("packages/app/x/y/z/w", ".rb")
    await tree.writePackage("packages/app/inner/deep", { name: "deep" })
    await tree.writeLanguageFiles("packages/app/inner/deep/p/q/r", ".rs")

    const byId = await languagesById()

    expect(byId.get("app")).toEqual(["go", "ts"])
    expect(byId.get("deep")).toEqual(["rs"])
  })

  it("holds the depth limit for the workspace root when it is one root among several", async () => {
    await tree.writeJson("nx.json", { version: 2 })
    await tree.writeJson("project.json", { name: "root" })
    await tree.writePackage(".", { name: "root", private: true })
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeJson("packages/app/project.json", { name: "app" })
    await tree.writePackage("packages/app", { name: "app" })
    await tree.writeLanguageFiles("packages/app/src", ".ts")
    await tree.writeLanguageFiles("a/b/c", ".go")
    await tree.writeLanguageFiles("x/y/z/w", ".rb")

    expect((await languagesById()).get("root")).toEqual(["go", "ts"])
  })

  it("collects the files of a component root whose name is decomposed", async () => {
    const decomposed = "café".normalize("NFD")
    await tree.writePnpmWorkspace("packages/*")
    await tree.writePackage(".", { name: "root", private: true })
    await tree.writePackage(`packages/${decomposed}`, { name: "caf" })
    await tree.writeLanguageFiles(`packages/${decomposed}/src`, ".go")

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components).toHaveLength(1)
    expect(components[0]?.languages).toEqual(["go"])
  })
})

describe("the languages in no Component", () => {
  const outside = async (...roots: string[]): Promise<string[]> =>
    (
      await languagesInNoComponent(
        tree.root,
        roots.map((root) => component({ id: "web", name: "web", roots: [root] })),
        {},
      )
    ).map(({ language, files }) => `${language} ${files}`)

  it("are counted at every depth, by id", async () => {
    await tree.writeLanguageFiles("web/src", ".ts")
    await tree.writeLanguageFiles("services/a/b/c/d/e", ".go", 10)
    await tree.writeLanguageFiles("scripts", ".ts", 11)

    expect(await outside("web")).toEqual(["go 10", "ts 11"])
  })

  it("leave out one below the census's threshold among the files outside", async () => {
    await tree.writeLanguageFiles("services/api", ".go", 9)
    await tree.writeLanguageFiles("tools", ".py", 10)
    await tree.writeLanguageFiles("scripts", ".ts", 200)

    expect(await outside("web")).toEqual(["ts 200"])
  })

  it.each([
    ["a directory whose name continues its root's", "web", ["ts 12"]],
    ["its own files, the root written with a trailing slash", "website/", ["go 12"]],
    ["its own file, the root naming one", "web/f0.go", ["go 11", "ts 12"]],
    ["any file, rooted at the workspace root", ".", []],
  ])("tell whether a Component holds %s", async (_, root, languages) => {
    await tree.writeLanguageFiles("web", ".go")
    await tree.writeLanguageFiles("website", ".ts")

    expect(await outside(root)).toEqual(languages)
  })
})
