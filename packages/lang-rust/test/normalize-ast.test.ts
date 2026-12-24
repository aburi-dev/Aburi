import { describe, expect, it } from "vitest"
import { normalizeAst } from "../src/index"
import { rust, symbolNamed } from "./fixtures/rust"

const normalized = async (source: string, qname = "f"): Promise<string> =>
  normalizeAst(await symbolNamed(rust(source), qname))

describe("normalizeAst syntax fingerprint contract", () => {
  it.each([
    [
      "adding a comment",
      "fn f() -> u32 {\n  1\n}",
      "/// F.\nfn f() -> u32 {\n  // one\n  1 /* x */\n}",
    ],
    [
      "a whitespace formatting change",
      "fn f(a: u32, b: u32) -> u32 {\n  a+b\n}",
      "fn f(\n  a: u32,\n  b: u32,\n) -> u32 {\n  a +\n    b\n}",
    ],
    ["a string's escapes", 'fn f() {\n  save("\\x41\\u{e9}");\n}', 'fn f() {\n  save("Aé");\n}'],
    [
      "the lines a string is laid out over",
      'fn f() {\n  save("a\\n  b");\n}',
      'fn f() {\n  save("a\n  b");\n}',
    ],
    ["a raw string", 'fn f() {\n  save("a\\\\d");\n}', 'fn f() {\n  save(r#"a\\d"#);\n}'],
    [
      "a string continued over a line break",
      'fn f() {\n  save("ab");\n}',
      'fn f() {\n  save("a\\\n     b");\n}',
    ],
    [
      "a carriage return in a raw string",
      'fn f() {\n  save(r"a\nb");\n}',
      'fn f() {\n  save(r"a\r\nb");\n}',
    ],
    [
      "a trailing comma",
      "fn f() {\n  save(a, b);\n}",
      "fn f() {\n  save(\n    a,\n    b,\n  );\n}",
    ],
    [
      "parentheses the grouping does not need",
      "fn f() -> u32 {\n  a * b + c\n}",
      "fn f() -> u32 {\n  ((a * b) + c)\n}",
    ],
    [
      "parentheses an operator's associativity makes idle",
      "fn f() -> u32 {\n  a - b - c\n}",
      "fn f() -> u32 {\n  (a - b) - c\n}",
    ],
    ["parentheses around a condition", "fn f() {\n  if ok {}\n}", "fn f() {\n  if (ok) {}\n}"],
    [
      "parentheses around a scrutinee and an argument",
      "fn f() {\n  match x { _ => save(a) }\n}",
      "fn f() {\n  match (x) { _ => save((a)) }\n}",
    ],
    [
      "a number's case and separators",
      "fn f() -> u32 {\n  0xff + 1000u32\n}",
      "fn f() -> u32 {\n  0xFF + 1_000_u32\n}",
    ],
    ["the return type", "fn f() -> u32 {\n  1\n}", "fn f() -> u64 {\n  1\n}"],
    ["an attribute", "fn f() {\n  go();\n}", "#[inline]\nfn f() {\n  go();\n}"],
  ])("%s leaves syntax unchanged", async (_label, before, after) => {
    expect(await normalized(after)).toBe(await normalized(before))
  })

  it.each([
    ["adding a statement", "fn f() -> u32 {\n  1\n}", "fn f() -> u32 {\n  let x = 0;\n  1\n}"],
    ["renaming an identifier", "fn f() -> u32 {\n  x\n}", "fn f() -> u32 {\n  y\n}"],
    ["renaming a parameter", "fn f(a: u32) {}", "fn f(b: u32) {}"],
    ["changing a literal", "fn f() -> u32 {\n  1\n}", "fn f() -> u32 {\n  2\n}"],
    [
      "changing a number's suffix",
      "fn f() -> u64 {\n  1u64\n}",
      "fn f() -> u64 {\n  1i64 as u64\n}",
    ],
    ["a byte string for a string", 'fn f() {\n  save("a");\n}', 'fn f() {\n  save(b"a");\n}'],
    ["changing an operator", "fn f() {\n  save(a + b);\n}", "fn f() {\n  save(a - b);\n}"],
    ["a tail made a statement", "fn f() {\n  go()\n}", "fn f() {\n  go();\n}"],
    [
      "regrouping by parentheses",
      "fn f() -> u32 {\n  a + b * c\n}",
      "fn f() -> u32 {\n  (a + b) * c\n}",
    ],
    [
      "regrouping against associativity",
      "fn f() -> u32 {\n  a - b - c\n}",
      "fn f() -> u32 {\n  a - (b - c)\n}",
    ],
    [
      "a cast's operand",
      "fn f() -> u32 {\n  (a + b) as u32\n}",
      "fn f() -> u32 {\n  a + b as u32\n}",
    ],
  ])("%s changes syntax", async (_label, before, after) => {
    expect(await normalized(after)).not.toBe(await normalized(before))
  })

  it("keeps the parentheses that keep a struct literal off a block", async () => {
    const before = "fn f() {\n  if x == (P { a: 1 }) {}\n}"
    const after = "fn f() {\n  if x == P { a: 1 } {}\n}"

    expect(await normalized(before)).toContain("parenthesized_expression")
    expect(await normalized(after)).not.toBe(await normalized(before))
  })

  it.each([
    ["a struct's field", "struct f { a: u32 }", "struct f { a: u64 }"],
    ["a constant's value", "const f: u32 = 1;", "const f: u32 = 2;"],
    ["an enum's variant", "enum f { A }", "enum f { A, B }"],
  ])("%s changes the syntax of a declaration read whole", async (_label, before, after) => {
    expect(await normalized(after)).not.toBe(await normalized(before))
  })
})
