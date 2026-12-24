import { createRequire } from "node:module"
import { extractFile } from "@aburi/test-harness"
import { irSchemaViolations, relativePath, useScratchWorkspace } from "@aburi/test-support"
import { AMBIENT_DECLARATION_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { GO_FILE_EXTENSIONS, langGoManifest, langGoPlugin } from "../src/index"
import { go, scanWithoutWarnings } from "./fixtures/go"

const workspace = useScratchWorkspace("go-plugin-contract")

describe("the manifest", () => {
  it("names the language go, the prefix every Symbol id carries", async () => {
    await workspace.writeSource("pkg/a.go", go("func Alpha() int { return 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(langGoManifest.languageId).toBe("go")
    expect(ir.workspace.languages).toEqual(["go"])
    expect(ir.symbols.map((symbol) => symbol.id)).toEqual(["go:pkg/a.go#Alpha"])
  })

  it("records the package the vendored grammar is copied from, at its installed version", async () => {
    const vendored = createRequire(import.meta.url)("@vscode/tree-sitter-wasm/package.json") as {
      version: string
    }
    await workspace.writeSource("pkg/a.go", go("func Alpha() int { return 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.generator.plugins).toContainEqual(
      expect.objectContaining({
        name: "lang-go",
        grammarRevision: `@vscode/tree-sitter-wasm@${vendored.version}`,
      }),
    )
    expect(irSchemaViolations(ir)).toEqual([])
  })
})

describe("every rationale extraction emits", () => {
  it("is one the manifest declares, or one the core reads off any language", async () => {
    const source = go(
      "type S struct{ a int }",
      "type I interface{ M() }",
      "type N int",
      "type A = S",
      "const C = 1",
      "var V = 2",
      "func F() int { return 1 }",
      "func (s S) M() {}",
      "func init() { F() }",
      "func init() { F() }",
      "func Asm(x int) int",
    )
    const { ctx, candidates } = await extractFile(langGoPlugin, "pkg/a.go", source)

    const emitted = [...new Set(candidates.flatMap((symbol) => symbol.derivedBy))]
    const undeclared = emitted.filter(
      (token) => ctx.registry.findDerivedByOwner(token)?.name !== langGoManifest.name,
    )

    expect(emitted.length).toBeGreaterThan(9)
    expect(undeclared).toEqual([AMBIENT_DECLARATION_DERIVED_BY])
  })
})

describe("the files this plugin claims", () => {
  it("is every .go file, a directory's files being one package", () => {
    expect(GO_FILE_EXTENSIONS).toEqual([".go"])
    expect(langGoPlugin.moduleLayout).toEqual({ extensions: ["go"], directoryPackage: true })
  })

  it("drops test data, vendored modules and the files and directories the go tool skips by name", async () => {
    await workspace.writeSource("pkg/testdata/fixture.go", go("func Alpha() int { return 1 }"))
    await workspace.writeSource(
      "vendor/github.com/acme/kit/kit.go",
      go("func Eta() int { return 1 }"),
    )
    await workspace.writeSource("pkg/_scratch.go", go("func Beta() int { return 1 }"))
    await workspace.writeSource("pkg/.hidden.go", go("func Gamma() int { return 1 }"))
    await workspace.writeSource("_examples/basic/main.go", go("func Epsilon() int { return 1 }"))
    await workspace.writeSource("pkg/.cache/gen.go", go("func Zeta() int { return 1 }"))
    await workspace.writeSource("pkg/a.go", go("func Delta() int { return 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.name)).toEqual(["Delta"])
  })

  it("marks the Symbols of a _test.go file as test code", async () => {
    await workspace.writeSource("pkg/a.go", go("func Alpha() int { return 1 }"))
    await workspace.writeSource("pkg/a_test.go", go("func TestAlpha() { Alpha() }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => [symbol.name, symbol.inTestFile ?? false])).toEqual([
      ["Alpha", false],
      ["TestAlpha", true],
    ])
  })
})

describe("langGoPlugin.releaseTree", () => {
  it("frees the tree it is given", async () => {
    const { tree } = await langGoPlugin.parseFile({
      path: relativePath("pkg/a.go"),
      content: go("func F() int { return 1 }"),
    })
    if (tree === null) throw new Error("the parse built no tree")
    expect(tree.rootNode.type).toBe("source_file")

    langGoPlugin.releaseTree(tree)

    expect(tree.rootNode).toBeNull()
  })
})

describe("a file the parser cannot read whole", () => {
  it("reports where each error sits, as recoverable, and reads the declarations around it", async () => {
    const source = go("func F( {", "}", "", "func G() int { return 1 }")
    const { errors } = await langGoPlugin.parseFile({
      path: relativePath("pkg/a.go"),
      content: source,
    })
    const { candidates } = await extractFile(langGoPlugin, "pkg/a.go", source)

    expect(errors.length).toBeGreaterThan(0)
    expect(errors.every((error) => error.recoverable && error.line === 3)).toBe(true)
    expect(candidates.map((symbol) => symbol.name)).toContain("G")
  })
})
