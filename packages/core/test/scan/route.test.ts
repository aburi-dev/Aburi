import { describe, expect, it } from "vitest"
import { buildLanguageRouter, CoreError } from "../../src"
import { langManifest, stubLanguagePlugin } from "../fixtures/plugins"

function plugin(name: string, fileExtensions: string[]) {
  return stubLanguagePlugin({ manifest: langManifest(name), fileExtensions })
}

describe("buildLanguageRouter", () => {
  it("routes a file to the plugin that declared its extension, whatever the case", () => {
    const ts = plugin("lang-typescript", [".ts", ".tsx"])
    const py = plugin("lang-python", [".py"])
    const router = buildLanguageRouter([ts, py])
    expect(router.route("src/index.ts")).toBe(ts)
    expect(router.route("src/App.tsx")).toBe(ts)
    expect(router.route("SRC/APP.TS")).toBe(ts)
    expect(router.route("scripts/build.py")).toBe(py)
  })

  it.each(["README.md", "Makefile"])(
    "answers null for %s, whose extension nobody claims",
    (path) => {
      const router = buildLanguageRouter([plugin("lang-typescript", [".ts"])])
      expect(router.route(path)).toBeNull()
    },
  )

  it.each([
    ["a decomposed declaration and a composed file name", ".ts\u0301", "src/a.t\u015b"],
    ["a composed declaration and a decomposed file name", ".t\u015b", "src/a.ts\u0301"],
  ])("routes %s to the same plugin", (_label, declared, path) => {
    const owner = plugin("lang-accented", [declared])
    expect(buildLanguageRouter([owner]).route(path)).toBe(owner)
  })

  it("refuses two plugins claiming one extension, naming both", () => {
    const build = () => buildLanguageRouter([plugin("lang-a", [".ts"]), plugin("lang-b", [".TS"])])
    expect(build).toThrow(CoreError)
    expect(build).toThrow(/"lang-a" and "lang-b"/)
  })

  it("lets one plugin be listed twice", () => {
    const ts = plugin("lang-typescript", [".ts"])
    expect(buildLanguageRouter([ts, ts]).route("a.ts")).toBe(ts)
  })

  it("lists every claimed extension lowercased", () => {
    const router = buildLanguageRouter([plugin("lang-typescript", [".TS", ".Tsx"])])
    expect([...router.knownExtensions].sort()).toEqual([".ts", ".tsx"])
  })

  it("gives a file its language's module layout, and the ECMAScript one where none is declared", () => {
    const python = { extensions: ["py"], directoryModule: "__init__" }
    const py = stubLanguagePlugin({
      manifest: langManifest("lang-python"),
      fileExtensions: [".py"],
      moduleLayout: python,
    })
    const router = buildLanguageRouter([plugin("lang-typescript", [".ts"]), py])
    expect(router.layoutOf("pkg/a.py")).toBe(python)
    expect(router.layoutOf("src/a.ts").directoryModule).toBe("index")
    expect(router.layoutOf("README.md").directoryModule).toBe("index")
    expect([...router.moduleLayouts]).toEqual([[py.manifest.languageId, python]])
  })

  it("takes a layout whose directory is one package of its files", () => {
    const go = { extensions: ["go"], directoryPackage: true as const }
    const plugin = stubLanguagePlugin({
      manifest: langManifest("lang-go"),
      fileExtensions: [".go"],
      moduleLayout: go,
    })
    expect(buildLanguageRouter([plugin]).layoutOf("billing/invoice.go")).toBe(go)
  })

  it.each([
    ["extensions written with their dot", { extensions: [".py"], directoryModule: "__init__" }],
    ["no extensions list", { directoryModule: "__init__" }],
    ["an empty extensions list", { extensions: [], directoryModule: "__init__" }],
    ["an empty extension", { extensions: [""], directoryModule: "__init__" }],
    ["a directory module holding a path", { extensions: ["py"], directoryModule: "a/b" }],
    ["an empty directory module", { extensions: ["py"], directoryModule: "" }],
    ["a directory package that is not true", { extensions: ["go"], directoryPackage: "yes" }],
    [
      "both a directory module and a directory package",
      { extensions: ["go"], directoryModule: "index", directoryPackage: true },
    ],
    ["a layout that is not an object", null],
  ])("refuses a module layout with %s, naming the plugin", (_what, moduleLayout) => {
    const build = () =>
      buildLanguageRouter([
        stubLanguagePlugin({
          manifest: langManifest("lang-odd"),
          fileExtensions: [".odd"],
          moduleLayout: moduleLayout as never,
        }),
      ])
    expect(build).toThrow(CoreError)
    expect(build).toThrow(/"lang-odd" declares moduleLayout/)
  })
})
