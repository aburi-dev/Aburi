import { describe, expect, it } from "vitest"
import { idsOf, normalizedOf, parseErrorsOf, parseSource, requireTree } from "./fixtures/ctx"

const lines = (...text: string[]): string => `${text.join("\n")}\n`

const COMMENT = lines(
  "export interface Comment {",
  "  id: number",
  "  body: string",
  "  in_reply_to_id?: number",
  "  path: string",
  "}",
  "export function isReply() {}",
)

describe("a name that opens a line with `in` or `instanceof`, below a line with no semicolon", () => {
  it.each([
    ["a member's name that goes on from `in`", COMMENT],
    ["a member named `in`", lines("interface C {", "  out: string", "  in: number", "}")],
    [
      "an optional member named `in`",
      lines("interface C {", "  out: string", "  in?: number", "}"),
    ],
    [
      "a member named `instanceof`",
      lines("interface C {", "  a: string", "  instanceof: number", "}"),
    ],
    ["a method named `in`", lines("interface C {", "  a: string", "  in(b: B): void", "}")],
    ["a class's field named `in`", lines("class C {", "  a = 1", "  in = 2", "}")],
    ["a class's method named `in`", lines("class C {", "  a = 1", "  in() {}", "}")],
    ["a member of a type literal", lines("type C = {", "  a: string", "  in$x: number", "}")],
    ["a name that goes on with a digit", lines("type C = {", "  a: string", "  in2: number", "}")],
    ["a name that goes on from `instanceof`", lines("let a = b", "instanceof_x.add(a)")],
    [
      "a statement in a body",
      lines("function f(id) {", "  const n = id + 1", "  in_q.add(n)", "}"),
    ],
    ["a statement at the start of its line", lines("const n = id + 1", "in_flight.add(n)")],
    ["one below a line comment", lines("let a = b", "// queue", "in_flight.add(a)")],
    ["one after a block comment", lines("let a = b", "/* the", " queue */ in_flight.add(a)")],
    ["one after CRLF", "let a = b\r\nin_flight.add(a)\r\n"],
  ])("parses clean as %s", async (_label, source) => {
    expect(await parseErrorsOf(source)).toEqual([])
    expect(await parseErrorsOf(source, "src/a.tsx")).toEqual([])
  })

  it("keeps the members and the declarations after it, under the names written", async () => {
    expect((await idsOf(COMMENT)).sort()).toEqual(["ts:src/a.ts#Comment", "ts:src/a.ts#isReply"])
    expect(requireTree((await parseSource(COMMENT)).tree).rootNode.text).toBe(COMMENT)
  })

  it.each([
    ["an interface", COMMENT, "ts:src/a.ts#Comment"],
    [
      "a function",
      lines("export function f(id: number) {", "  const n = id + 1", "  in_flight.add(n)", "}"),
      "ts:src/a.ts#f",
    ],
  ])("describes %s as the one written with semicolons", async (_label, source, id) => {
    const separated = source.replace(/(?<=[a-z1])$/gm, ";")
    expect(separated).not.toBe(source)
    expect(await normalizedOf(source, id)).toBe(await normalizedOf(separated, id))
  })

  it("still reports an error elsewhere in the file, where it is", async () => {
    expect(await parseErrorsOf(`${COMMENT}f(a b)\n`)).toEqual(["8:5 syntax error"])
  })

  it.each([
    ["an `in` that goes on from the line above", lines("export const x = key", "  in (table)")],
    [
      "an `instanceof` that goes on from the line above",
      lines("export const x = e", "  instanceof (Failure)"),
    ],
    [
      "a field's value that goes on with `in`",
      lines("export class x {", "  held = key", "    in (table)", "}"),
    ],
    ["a mapped type's `in`", lines("export type x = {", "  [K", "  in Keys]: string", "}")],
    ["an `in` after a comment within the line", lines("export const x = key /* c */ in table")],
    [
      "a loop's `in` on a line of its own",
      lines("export function x(obj) {", "  for (const k", "    in obj) use(k)", "}"),
    ],
    [
      "a variance annotation on a line of its own",
      lines("export interface x<", "  in T", "> {", "  put(value: T): void", "}"),
    ],
    ["text in a template", lines("export const x = `", "in_flight", "in: a", "`")],
  ])("leaves %s as it parses, in a file the repair is made in", async (_label, source) => {
    const id = "ts:src/a.ts#x"
    expect(await parseErrorsOf(source)).toEqual([])
    const repaired = `${source}let a = b\nin_flight.add(a)\n`
    expect(await parseErrorsOf(repaired)).toEqual([])
    expect(await normalizedOf(repaired, id)).toBe(await normalizedOf(source, id))
  })
  it("leaves JSX text that opens a line with `in` as it parses", async () => {
    const source = lines(
      "export const x = () => (",
      "  <p>",
      "    in_flight",
      "    in a",
      "  </p>",
      ")",
    )
    const repaired = `${source}let a = b\nin_flight.add(a)\n`
    expect(await parseErrorsOf(repaired, "src/a.tsx")).toEqual([])
    const id = "ts:src/a.tsx#x"
    expect(await normalizedOf(repaired, id, "src/a.tsx")).toBe(
      await normalizedOf(source, id, "src/a.tsx"),
    )
  })
})
