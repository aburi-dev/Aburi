import { createRequire } from "node:module"
import { extractFile } from "@aburi/test-harness"
import { irSchemaViolations, relativePath, useScratchWorkspace } from "@aburi/test-support"
import { ABSTRACT_DECLARATION_DERIVED_BY, AMBIENT_DECLARATION_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { langRustManifest, langRustPlugin, RUST_FILE_EXTENSIONS } from "../src/index"
import { rust, scanWithoutWarnings } from "./fixtures/rust"

const workspace = useScratchWorkspace("rust-plugin-contract")

describe("the manifest", () => {
  it("names the language rs, the prefix every Symbol id carries", async () => {
    await workspace.writeSource("src/lib.rs", rust("pub fn alpha() -> u32 { 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(langRustManifest.languageId).toBe("rs")
    expect(ir.workspace.languages).toEqual(["rs"])
    expect(ir.symbols.map((symbol) => symbol.id)).toEqual(["rs:src/lib.rs#alpha"])
  })

  it("records the package the vendored grammar is copied from, at its installed version", async () => {
    const vendored = createRequire(import.meta.url)("@vscode/tree-sitter-wasm/package.json") as {
      version: string
    }
    await workspace.writeSource("src/lib.rs", rust("pub fn alpha() -> u32 { 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.generator.plugins).toContainEqual(
      expect.objectContaining({
        name: "lang-rust",
        grammarRevision: `@vscode/tree-sitter-wasm@${vendored.version}`,
      }),
    )
    expect(irSchemaViolations(ir)).toEqual([])
  })
})

describe("every rationale extraction emits", () => {
  it("is one the manifest declares, or one the core reads off any language", async () => {
    const source = rust(
      "struct S { a: u32 }",
      "union U { a: u32 }",
      "enum E { A }",
      "trait T { fn m(&self); fn d(&self) {} }",
      "type A = S;",
      "const C: u32 = 1;",
      "static V: u32 = 2;",
      "fn f() -> u32 { 1 }",
      "impl S { fn m(&self) {} }",
      "impl T for S { fn m(&self) {} }",
      'extern "C" { fn ext(); }',
      "mod inner {}",
    )
    const { ctx, candidates } = await extractFile(langRustPlugin, "src/lib.rs", source)

    const emitted = [...new Set(candidates.flatMap((symbol) => symbol.derivedBy))]
    const undeclared = emitted.filter(
      (token) => ctx.registry.findDerivedByOwner(token)?.name !== langRustManifest.name,
    )

    expect(emitted.length).toBeGreaterThan(14)
    expect(undeclared.sort()).toEqual(
      [ABSTRACT_DECLARATION_DERIVED_BY, AMBIENT_DECLARATION_DERIVED_BY].sort(),
    )
  })

  it("writes every extKind the manifest declares, and the scan keeps it", async () => {
    await workspace.writeSource(
      "src/lib.rs",
      rust(
        "pub enum Shape { Circle(f64), Unit }",
        "pub async fn load() -> u32 { 1 }",
        "pub fn area(s: Shape) -> f64 { match s { Shape::Circle(r) => r, Shape::Unit => 0.0 } }",
      ),
    )

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => [symbol.name, symbol.extKind])).toEqual([
      ["Shape", "fp:adt:sum"],
      ["area", "fp:match:exhaustive"],
      ["load", "fp:effect:future"],
    ])
    expect(irSchemaViolations(ir)).toEqual([])
  })
})

describe("the files this plugin claims", () => {
  it("is every .rs file, a module being a file or a directory's mod.rs", () => {
    expect(RUST_FILE_EXTENSIONS).toEqual([".rs"])
    expect(langRustPlugin.moduleLayout).toEqual({ extensions: ["rs"], directoryModule: "mod" })
  })

  it("leaves out what Cargo builds by the .gitignore cargo new writes, and reads a target module", async () => {
    await workspace.writeSource(".gitignore", "/target\n")
    await workspace.writeSource("target/debug/build/out.rs", rust("pub fn built() -> u32 { 1 }"))
    await workspace.writeSource("src/target/mod.rs", rust("pub fn triple() -> u32 { 1 }"))

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.name)).toEqual(["triple"])
  })

  it.each([
    ["an integration test", "tests/it.rs"],
    ["a benchmark", "benches/it.rs"],
    ["the file `mod tests;` names", "src/parser/tests.rs"],
  ])("marks the Symbols of %s as test code", async (_case, file) => {
    await workspace.writeSource("src/lib.rs", rust("pub fn alpha() -> u32 { 1 }"))
    await workspace.writeSource(file, rust("#[test]", "fn checks() { app::alpha(); }"))

    const ir = await scanWithoutWarnings(workspace.root)

    const marked = ir.symbols.filter((symbol) => symbol.inTestFile === true)
    expect(marked.map((symbol) => symbol.name)).toEqual(["checks"])
  })
})

describe("langRustPlugin.releaseTree", () => {
  it("frees the tree it is given", async () => {
    const { tree } = await langRustPlugin.parseFile({
      path: relativePath("src/lib.rs"),
      content: rust("fn f() -> u32 { 1 }"),
    })
    if (tree === null) throw new Error("the parse built no tree")
    expect(tree.rootNode.type).toBe("source_file")

    langRustPlugin.releaseTree(tree)

    expect(tree.rootNode).toBeNull()
  })
})

describe("a file the parser cannot read whole", () => {
  it("reports where each error sits, as recoverable, and reads the declarations around it", async () => {
    const source = rust("fn f( {", "}", "", "fn g() -> u32 { 1 }")
    const { errors } = await langRustPlugin.parseFile({
      path: relativePath("src/lib.rs"),
      content: source,
    })
    const { candidates } = await extractFile(langRustPlugin, "src/lib.rs", source)

    expect(errors.length).toBeGreaterThan(0)
    expect(errors.map((error) => [error.recoverable, error.line])).toEqual([[true, 1]])
    expect(candidates.map((symbol) => symbol.name)).toContain("g")
  })
})
