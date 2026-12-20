import { createRequire } from "node:module"
import { CoreError, scan } from "@aburi/core"
import { extractFile } from "@aburi/test-harness"
import {
  errorFrom,
  irSchemaViolations,
  noopRegistry,
  relativePath,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { VocabRegistry } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  langTypescriptManifest,
  langTypescriptPlugin,
  TYPESCRIPT_FILE_DROP_PATTERNS,
  TYPESCRIPT_FILE_EXTENSIONS,
} from "../src/index"
import { idsOf } from "./fixtures/ctx"
import { scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("plugin-contract")

describe("the manifest's languageId", () => {
  it("is the prefix the plugin writes onto every Symbol id, not the manifest name", async () => {
    const ids = await idsOf("export function alpha() {}\n")

    expect(langTypescriptPlugin.manifest.languageId).toBe("ts")
    expect(ids).toEqual(["ts:src/a.ts#alpha"])
  })
})

describe("a host whose plugin registry cannot say which calls never return", () => {
  it("ends the scan as the plugin initializes, rather than withdrawing the files that call an import", async () => {
    const { isExitCall: _, ...older } = noopRegistry
    await workspace.writeSource(
      "src/a.ts",
      'import { save } from "./db"\nexport function f(x: boolean) { if (x) save() }\n',
    )

    const err = await errorFrom(CoreError, () =>
      scan({
        workspaceRoot: workspace.root,
        config: {},
        languages: [langTypescriptPlugin],
        frameworks: [],
        effects: [],
        registry: older as VocabRegistry,
      }),
    )

    expect(err).toMatchObject({ code: "plugin-init-failed", value: "lang-typescript" })
    expect(err.message).toBe(
      'Plugin "lang-typescript" failed to initialize: the host\'s plugin registry has no isExitCall, which this @aburi/lang-typescript reads to tell whether a call returns. Update @aburi/cli to the version released with it.',
    )
  })
})

describe("the manifest's grammarRevision", () => {
  it("records the package the vendored grammars are copied from, at its installed version", async () => {
    const vendored = createRequire(import.meta.url)("@vscode/tree-sitter-wasm/package.json") as {
      version: string
    }
    await workspace.writeSource("src/a.ts", "export function alpha() {}\n")

    const ir = await scanWithoutWarnings(workspace.root)

    expect(ir.generator.plugins).toContainEqual(
      expect.objectContaining({
        name: "lang-typescript",
        grammarRevision: `@vscode/tree-sitter-wasm@${vendored.version}`,
      }),
    )
    expect(irSchemaViolations(ir)).toEqual([])
  })
})

describe("every rationale extraction emits is one the manifest declares", () => {
  it.each([
    ["export const { a } = m", ["destructured-binding"]],
    ["export const x = 1", ["export-keyword"]],
    ["export const f = () => 1", ["variable-assigned-function", "export-keyword"]],
    ["export const A = class { m() {} }", ["variable-assigned-class", "class-method"]],
    ["export class A { m() {} }", ["export-keyword", "class-method"]],
    ["export class A { static m() {} }", ["static-method"]],
    ["export class A { constructor() {} }", ["constructor-declaration"]],
    ["export class A { f = () => 1 }", ["field-assigned-function"]],
    ["export interface I {}", ["interface-declaration", "export-keyword"]],
    ["export type T = 1", ["type-alias", "export-keyword"]],
    ["export enum E { A }", ["enum-declaration", "export-keyword"]],
    ["export namespace N {}", ["namespace-declaration", "export-keyword"]],
    ["export declare interface I {}", ["interface-declaration", "export-keyword"]],
    ["export default function () {}", ["export-default"]],
    ["export default interface I {}", ["interface-declaration", "export-default"]],
    ["const x = 1\nexport { x, x as y, x as default }", ["export-clause:x", "export-clause:y"]],
    ["export class A { get v() { return 1 } }", ["accessor-declaration"]],
    [
      "export class A { get v() { return 1 } set v(n) {} }",
      ["accessor-declaration", "declaration-merged"],
    ],
    ["export abstract class A { abstract m(): void }", ["abstract-declaration"]],
    ["export declare function f(): void", ["ambient-declaration"]],
    [
      "export const o = { m() {}, f: () => {} }",
      ["object-literal-initializer", "object-method", "property-assigned-function"],
    ],
    ["export const h = withAuth(() => {})", ["call-argument-function"]],
    ["export const h = (() => { q() })()", ["invoked-function"]],
    ["doThing()", ["module-scope"]],
    [
      'app.route("/x").get(() => {})',
      ["call-statement:app.get", "chained-call", "path-literal:/x", "inline-handler"],
    ],
    ["app.use(logger)", ["call-statement:app.use", "argument-names:logger"]],
    ["<script setup>\nload()\n</script>\n", ["component-script"], "src/Counter.vue"],
  ])("declares the rationales %s produces", async (source, expected, path = "src/a.ts") => {
    const { ctx, candidates } = await extractFile(langTypescriptPlugin, path, source)
    const emitted = candidates.flatMap((s) => s.derivedBy)
    const undeclared = emitted.filter(
      (token) => ctx.registry.findDerivedByOwner(token)?.name !== langTypescriptManifest.name,
    )

    expect(emitted).toEqual(expect.arrayContaining(expected))
    expect(undeclared).toEqual([])
  })
})

describe("the files this plugin claims and drops", () => {
  it("claims every TypeScript and JavaScript module extension, and Vue's and Svelte's components", () => {
    expect([...TYPESCRIPT_FILE_EXTENSIONS].sort()).toEqual([
      ".cjs",
      ".cts",
      ".js",
      ".jsx",
      ".mjs",
      ".mts",
      ".svelte",
      ".ts",
      ".tsx",
      ".vue",
    ])
  })

  it("drops a declaration file in each of the three module spellings", () => {
    expect([...TYPESCRIPT_FILE_DROP_PATTERNS].sort()).toEqual([
      "**/*.d.cts",
      "**/*.d.mts",
      "**/*.d.ts",
    ])
  })
})

describe("langTypescriptPlugin.releaseTree", () => {
  it("frees the tree it is given", async () => {
    const { tree } = await langTypescriptPlugin.parseFile({
      path: relativePath("src/a.ts"),
      content: "export function f() { return 1 }\n",
    })
    if (tree === null) throw new Error("the parse built no tree")
    expect(tree.rootNode.type).toBe("program")

    langTypescriptPlugin.releaseTree(tree)

    expect(tree.rootNode).toBeNull()
  })
})
