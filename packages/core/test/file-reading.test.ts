import { relativePath } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { type ClassifiedFile, oncePerFile, oncePerModule, type SyntaxNode } from "../src/index"

const fileOf = (content: string, imports: ClassifiedFile["imports"] = []): ClassifiedFile => ({
  file: { path: relativePath("src/a.ts"), content },
  imports,
})

describe("oncePerFile", () => {
  function counted() {
    const read: string[] = []
    const lengthOf = oncePerFile((ctx) => {
      read.push(ctx.file.content)
      return ctx.file.content.length
    })
    return { read, lengthOf }
  }

  it("reads a file for the first Symbol that asks", () => {
    const { read, lengthOf } = counted()
    const ctx = fileOf("four")

    expect([lengthOf(ctx), lengthOf({ ...ctx })]).toEqual([4, 4])
    expect(read).toEqual(["four"])
  })

  it.each([
    ["another file", "seven!!"],
    ["another file of the same text", "four"],
  ])("reads %s, though it shares the first's empty list of imports", (_, content) => {
    const { read, lengthOf } = counted()
    const first = fileOf("four")

    lengthOf(first)

    expect(lengthOf(fileOf(content, first.imports))).toBe(content.length)
    expect(read).toEqual(["four", content])
  })

  it("reads a file again once it is extracted again", () => {
    const { read, lengthOf } = counted()
    const first = fileOf("four")

    lengthOf(first)
    lengthOf({ ...first, imports: [] })

    expect(read).toEqual(["four", "four"])
  })

  it("asks again after a reading that threw", () => {
    let asked = 0
    const failingOnce = oncePerFile(() => {
      asked += 1
      if (asked === 1) throw new Error("unreadable")
      return asked
    })
    const ctx = fileOf("four")

    expect(() => failingOnce(ctx)).toThrow("unreadable")
    expect(failingOnce(ctx)).toBe(2)
  })
})

describe("oncePerModule", () => {
  const node = (type: string, parent: SyntaxNode | null): SyntaxNode & { parent: unknown } => ({
    type,
    text: "",
    parent,
    children: [],
    namedChildren: [],
    childForFieldName: () => null,
    startPosition: { row: 0 },
  })

  it("reads the module the first node that asks is written in, once for them all", () => {
    const read: SyntaxNode[] = []
    const program = node("program", null)
    const statement = node("expression_statement", program)
    const moduleOf = oncePerModule((_ctx, written) => {
      read.push(written)
      return written.type
    })
    const ctx = fileOf("run()")

    expect(
      [node("call_expression", statement), statement].map((each) => moduleOf(ctx, each)),
    ).toEqual(["program", "program"])
    expect(read).toEqual([program])
  })
})
