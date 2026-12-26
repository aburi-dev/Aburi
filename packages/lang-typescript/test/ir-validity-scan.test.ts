import { assertIRIntegrity, serializeCanonical } from "@aburi/core"
import { irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("ir-validity")

describe("scan — a rule longer than the schema allows", () => {
  it("writes the IR the frozen schema accepts, counting characters as code points", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `order.f${i} > ${i}`).join(" && ")
    const parcel = "📦".repeat(60)
    await workspace.writeSource(
      "src/price.ts",
      [
        "export function price(order: any): number {",
        `  if (${long}) throw new Error("over the limit")`,
        `  if (order.label === "${parcel}" || order.label === "${parcel}") return 0`,
        `  return ${long.replaceAll(" && ", " + ")}`,
        "}",
        "",
      ].join("\n"),
    )
    const { ir } = await scanTypeScript(workspace.root)

    expect(ir.symbols.flatMap((s) => s.rules).map((r) => r.type)).toEqual([
      "guard",
      "throw",
      "guard",
      "return",
    ])
    expect(irSchemaViolations(JSON.parse(serializeCanonical(ir)))).toEqual([])
  })
})

describe("scan — a workspace whose entities are declared more than once", () => {
  it("produces a document that passes every integrity invariant", async () => {
    await workspace.writeSource(
      "src/box.ts",
      [
        "export class Box {",
        "  #v = 0",
        "  get value() {",
        "    return this.#v",
        "  }",
        "  set value(n: number) {",
        "    audit(n)",
        "    this.#v = n",
        "  }",
        "}",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/repo.ts",
      [
        "export class Repo {",
        "  find(id: string): number",
        "  find(id: number): number",
        "  find(id: unknown): number {",
        "    return lookup(id)",
        "  }",
        "}",
        "",
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/merged.ts",
      [
        "export namespace N {",
        "  export const a = 1",
        "}",
        "export namespace N {",
        "  export const b = 2",
        "}",
        "export class C {}",
        "export namespace C {",
        "  export const c = 3",
        "}",
        "",
      ].join("\n"),
    )
    const result = await scanTypeScript(workspace.root)
    const ids = result.ir.symbols.map((symbol) => symbol.id)

    expect(result.skipped).toEqual([])
    expect(result.extractionFailures).toEqual([])
    expect(new Set(ids).size).toBe(ids.length)
    expect(() => assertIRIntegrity(result.ir)).not.toThrow()
  })
})

describe("scan — source under dot directories", () => {
  it("scans a file under a dot directory like any other, .git apart, into a valid document", async () => {
    await workspace.writeSource("src/a.ts", "export function a() { return 1 }\n")
    await workspace.writeSource(
      ".github/actions/deploy/src/main.ts",
      "export function run() { return 1 }\n",
    )
    await workspace.writeSource(".storybook/main.ts", "export function config() { return 1 }\n")
    await workspace.writeSource(".git/hooks/pre-commit.ts", "export function hook() { return 1 }\n")

    const { ir } = await scanTypeScript(workspace.root)

    expect(ir.symbols.map((symbol) => symbol.id)).toEqual([
      "ts:.github/actions/deploy/src/main.ts#run",
      "ts:.storybook/main.ts#config",
      "ts:src/a.ts#a",
    ])
    expect([ir.stats.totalFiles, ir.stats.parsedFiles]).toEqual([3, 3])
    expect(irSchemaViolations(JSON.parse(serializeCanonical(ir)))).toEqual([])
  })
})

describe("scan — a name saved in decomposed Unicode", () => {
  const composed = "caf\u00e9"
  const decomposed = "cafe\u0301"

  it.each([
    ["decomposed, as the declaration is", decomposed],
    ["composed", composed],
  ])("names the Symbol in NFC, so a call spelled %s reaches it", async (_, called) => {
    await workspace.writeSource("src/name.ts", `export function ${decomposed}() { return 1 + 1 }\n`)
    await workspace.writeSource(
      "src/use.ts",
      `import { ${called} } from "./name"\nexport function use() { return ${called}() }\n`,
    )
    const { ir } = await scanTypeScript(workspace.root)

    expect(ir.symbols.map((s) => [s.id, s.name])).toEqual([
      [`ts:src/name.ts#${composed}`, composed],
      ["ts:src/use.ts#use", "use"],
    ])
    expect(ir.symbols[1]?.calls.map((c) => c.resolved)).toEqual([`ts:src/name.ts#${composed}`])
  })

  it.each([
    ["two bindings", `export const ${composed} = 1\nexport const ${decomposed} = 2\n`],
    ["two members of a class", `export class A { ${composed}() {} ${decomposed}() {} }\n`],
  ])("withdraws a file whose two spellings are %s, which claim one id", async (_, source) => {
    await workspace.writeSource("src/name.ts", source)
    const { ir, skipped } = await scanTypeScript(workspace.root)

    expect(ir.symbols).toEqual([])
    expect(skipped.map(({ path, reason }) => [path, reason])).toEqual([
      ["src/name.ts", "extraction-failed"],
    ])
  })
})
