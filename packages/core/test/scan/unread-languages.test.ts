import { CORE_FRAMEWORK_DETECTION } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { detectComponents } from "../../src"
import { scanStubs } from "../fixtures/plugins"
import { useWorkspaceTree } from "../fixtures/workspace"

const tree = useWorkspaceTree("unread-languages")

async function scanDetected() {
  const { components } = await detectComponents({
    workspaceRoot: tree.root,
    frameworkDetection: CORE_FRAMEWORK_DETECTION,
  })
  const result = await scanStubs(tree.root, { components })
  return { result, languages: components.map((c) => [c.id, c.languages]) }
}

async function twoPackages(): Promise<void> {
  await tree.writePnpmWorkspace("packages/*")
  await tree.writePackage("packages/web", { name: "web" })
  await tree.writePackage("packages/ml", { name: "ml" })
}

describe("scan — files of a language no loaded plugin reads", () => {
  it("names the Component that holds them, with how many, and counts them nowhere", async () => {
    await twoPackages()
    await tree.writeLanguageFiles("packages/web/src", ".stub", 1)
    await tree.writeLanguageFiles("packages/ml/src", ".py", 10)
    await tree.writeLanguageFiles("packages/ml/tools", ".go", 12)

    const { result, languages } = await scanDetected()

    expect(languages).toEqual([
      ["ml", ["go", "py"]],
      ["web", ["ts"]],
    ])
    expect(result.unreadLanguages).toEqual([
      { component: "ml", language: "go", files: 12 },
      { component: "ml", language: "py", files: 10 },
    ])
    expect([result.ir.stats.totalFiles, result.skipped]).toEqual([1, []])
  })

  it.each([
    ["the `ts` a Component falls back to", ".ts", 3],
    ["fewer files than the census names a language for", ".py", 9],
  ])("passes over %s", async (_, extension, count) => {
    await twoPackages()
    await tree.writeLanguageFiles("packages/web/src", ".stub", 1)
    await tree.writeLanguageFiles("packages/web/scripts", extension, count)

    const { result } = await scanDetected()

    expect(result.unreadLanguages).toEqual([])
  })

  it("passes over files too few among those it reads", async () => {
    await twoPackages()
    await tree.writeLanguageFiles("packages/web/src", ".stub", 200)
    await tree.writeLanguageFiles("packages/web/scripts", ".py", 10)

    const { result } = await scanDetected()

    expect(result.unreadLanguages).toEqual([])
  })

  it("names files deeper than the census reads, which leaves them out of the languages", async () => {
    await twoPackages()
    await tree.writeLanguageFiles("packages/ml/a/b/c/d", ".py", 10)

    const { result, languages } = await scanDetected()

    expect(languages).toContainEqual(["ml", ["ts"]])
    expect(result.unreadLanguages).toEqual([{ component: "ml", language: "py", files: 10 }])
  })

  it("counts a file towards the innermost Component that holds it", async () => {
    await tree.writePnpmWorkspace("packages/*", "packages/*/plugins/*")
    await tree.writePackage("packages/ml", { name: "ml" })
    await tree.writePackage("packages/ml/plugins/torch", { name: "ml-torch" })
    await tree.writeLanguageFiles("packages/ml/src", ".py", 10)
    await tree.writeLanguageFiles("packages/ml/plugins/torch/src", ".py", 11)

    const { result } = await scanDetected()

    expect(result.unreadLanguages).toEqual([
      { component: "ml", language: "py", files: 10 },
      { component: "ml-torch", language: "py", files: 11 },
    ])
  })

  it("counts the files no Component holds apart, after every Component's", async () => {
    await tree.writePnpmWorkspace("packages/*")
    await tree.writePackage("packages/web", { name: "web" })
    await tree.writeLanguageFiles("packages/web/src", ".stub", 1)
    await tree.writeLanguageFiles("packages/web/scripts", ".rb", 10)
    await tree.writeLanguageFiles("scripts", ".py", 10)
    await tree.writeLanguageFiles("tools", ".go", 9)

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })
    const result = await scanStubs(tree.root, { components })

    expect(components.map((component) => component.roots)).toEqual([["packages/web"]])
    expect(result.unreadLanguages).toEqual([
      { component: "web", language: "rb", files: 10 },
      { component: null, language: "py", files: 10 },
    ])
  })

  it("passes over files .gitignore leaves out", async () => {
    await twoPackages()
    await tree.writeSource(".gitignore", "packages/ml/src/\n")
    await tree.writeLanguageFiles("packages/ml/src", ".py", 10)
    await tree.writeLanguageFiles("packages/ml/tools", ".py", 10)

    const { result } = await scanDetected()

    expect(result.unreadLanguages).toEqual([{ component: "ml", language: "py", files: 10 }])
  })
})
