import { createRequire } from "node:module"
import { extractFile } from "@aburi/test-harness"
import { irSchemaViolations, relativePath, useScratchWorkspace } from "@aburi/test-support"
import { ABSTRACT_DECLARATION_DERIVED_BY, ACCESSOR_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { langPythonManifest, langPythonPlugin, PYTHON_FILE_EXTENSIONS } from "../src/index"
import { py, scanWithoutWarnings } from "./fixtures/python"

const workspace = useScratchWorkspace("python-plugin-contract")

describe("the manifest", () => {
  it("names the language py, the prefix every Symbol id carries", async () => {
    await workspace.writeSource("pkg/a.py", "def alpha(): return 1\n")

    const ir = await scanWithoutWarnings(workspace.root)

    expect(langPythonManifest.languageId).toBe("py")
    expect(ir.workspace.languages).toEqual(["py"])
    expect(ir.symbols.map((symbol) => symbol.id)).toEqual(["py:pkg/a.py#alpha"])
  })

  it("records the package the vendored grammar is copied from, at its installed version", async () => {
    const vendored = createRequire(import.meta.url)("@vscode/tree-sitter-wasm/package.json") as {
      version: string
    }
    await workspace.writeSource("pkg/a.py", "def alpha(): return 1\n")

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.generator.plugins).toContainEqual(
      expect.objectContaining({
        name: "lang-python",
        grammarRevision: `@vscode/tree-sitter-wasm@${vendored.version}`,
      }),
    )
    expect(irSchemaViolations(ir)).toEqual([])
  })
})

describe("the modules pytest and Django find tests in", () => {
  it.each([
    ["shop/test_models.py", true],
    ["shop/models_test.py", true],
    ["shop/tests.py", true],
    ["conftest.py", true],
    ["shop/latest.py", false],
    ["shop/contest.py", false],
  ])("%s holds test code: %s", async (file, test) => {
    await workspace.writeSource(file, "def alpha(): return 1\n")

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.inTestFile ?? false)).toEqual([test])
  })
})

describe("every rationale extraction emits", () => {
  it("is one the manifest declares, or one the core reads off any language", async () => {
    const source = py(
      "from abc import ABC, abstractmethod",
      "from enum import Enum",
      "from typing import Protocol, TypedDict, overload",
      "class E(Enum):",
      "    A = 1",
      "class P(Protocol):",
      "    def m(self) -> int: ...",
      "class T(TypedDict):",
      "    a: int",
      "class A(ABC):",
      "    @abstractmethod",
      "    def run(self): ...",
      "    @staticmethod",
      "    def s(): return 1",
      "    @classmethod",
      "    def c(cls): return 1",
      "    @property",
      "    def p(self): return 1",
      "@overload",
      "def f(x: int) -> int: ...",
      "def f(x): return x",
      "g = lambda: 1",
      "X = 1",
      "Y: int = 2",
      "a, b = 1, 2",
      "type U = int",
      "print(X)",
    )
    const { ctx, candidates } = await extractFile(langPythonPlugin, "pkg/a.py", source)

    const emitted = [...new Set(candidates.flatMap((symbol) => symbol.derivedBy))]
    const undeclared = emitted.filter(
      (token) => ctx.registry.findDerivedByOwner(token)?.name !== langPythonManifest.name,
    )

    expect(emitted.length).toBeGreaterThan(15)
    expect(undeclared.sort()).toEqual([ABSTRACT_DECLARATION_DERIVED_BY, ACCESSOR_DERIVED_BY])
  })
})

describe("the files this plugin claims", () => {
  it("is every .py module, laid out with packages as directories of __init__", () => {
    expect(PYTHON_FILE_EXTENSIONS).toEqual([".py"])
    expect(langPythonPlugin.moduleLayout).toEqual({
      extensions: ["py"],
      directoryModule: "__init__",
    })
  })

  it("drops what protoc generates", async () => {
    await workspace.writeSource("pkg/user_pb2.py", "def alpha(): return 1\n")
    await workspace.writeSource("pkg/user_pb2_grpc.py", "def beta(): return 1\n")
    await workspace.writeSource("pkg/user.py", "def gamma(): return 1\n")

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.name)).toEqual(["gamma"])
  })
})

describe("langPythonPlugin.releaseTree", () => {
  it("frees the tree it is given", async () => {
    const { tree } = await langPythonPlugin.parseFile({
      path: relativePath("pkg/a.py"),
      content: "def f(): return 1\n",
    })
    if (tree === null) throw new Error("the parse built no tree")
    expect(tree.rootNode.type).toBe("module")

    langPythonPlugin.releaseTree(tree)

    expect(tree.rootNode).toBeNull()
  })
})

describe("a file the parser cannot read whole", () => {
  it("reports where each error sits, as recoverable", async () => {
    const { errors } = await langPythonPlugin.parseFile({
      path: relativePath("pkg/a.py"),
      content: "def f(:\n    return 1\n",
    })

    expect(errors.length).toBeGreaterThan(0)
    expect(errors.every((error) => error.recoverable && error.line === 1)).toBe(true)
  })
})
