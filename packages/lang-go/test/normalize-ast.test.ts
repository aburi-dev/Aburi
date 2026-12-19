import { describe, expect, it } from "vitest"
import { normalizeAst } from "../src/index"
import { go, symbolNamed } from "./fixtures/go"

const normalized = async (source: string, qname = "f"): Promise<string> =>
  normalizeAst(await symbolNamed(go(source), qname))

describe("normalizeAst syntax fingerprint contract", () => {
  it.each([
    [
      "adding a comment",
      "func f() int {\n\treturn 1\n}",
      "// F.\nfunc f() int {\n\t// one\n\treturn 1 /* x */\n}",
    ],
    [
      "a whitespace formatting change",
      "func f(a, b int) int {\n\treturn a+b\n}",
      "func f(a,\n\tb int,\n) int {\n\treturn a +\n\t\tb\n}",
    ],
    ["a string's quotes", 'func f() {\n\tsave("x")\n}', "func f() {\n\tsave(`x`)\n}"],
    ["a string's escapes", 'func f() {\n\tsave("\\x41\\u00e9")\n}', 'func f() {\n\tsave("Aé")\n}'],
    [
      "a character written as the bytes of its UTF-8 encoding",
      'func f() {\n\tsave("\\xe2\\x82\\xac")\n}',
      'func f() {\n\tsave("€")\n}',
    ],
    [
      "a carriage return in a raw string",
      "func f() {\n\tsave(`a\nb`)\n}",
      "func f() {\n\tsave(`a\r\nb`)\n}",
    ],
    [
      "a trailing comma",
      "func f() {\n\tsave(a, b)\n}",
      "func f() {\n\tsave(\n\t\ta,\n\t\tb,\n\t)\n}",
    ],
    ["semicolons", "func f() {\n\tsave(a); save(b);\n}", "func f() {\n\tsave(a)\n\tsave(b)\n}"],
    [
      "parentheses the grouping does not need",
      "func f() int {\n\treturn a*b + c\n}",
      "func f() int {\n\treturn ((a * b) + c)\n}",
    ],
    [
      "parentheses an operator's associativity makes idle",
      "func f() int {\n\treturn a - b - c\n}",
      "func f() int {\n\treturn (a - b) - c\n}",
    ],
    [
      "parentheses a shift's precedence over an addition makes idle",
      "func f() int {\n\treturn a << b + c\n}",
      "func f() int {\n\treturn (a << b) + c\n}",
    ],
    [
      "parentheses an and-not's precedence over an or makes idle",
      "func f() int {\n\treturn a &^ b | c\n}",
      "func f() int {\n\treturn (a &^ b) | c\n}",
    ],
    [
      "parentheses around a condition",
      "func f() {\n\tif ok {\n\t}\n}",
      "func f() {\n\tif (ok) {\n\t}\n}",
    ],
    [
      "a number's case and separators",
      "func f() int {\n\treturn 0XFF + 1_000\n}",
      "func f() int {\n\treturn 0xff + 1000\n}",
    ],
  ])("%s leaves syntax unchanged", async (_label, before, after) => {
    expect(await normalized(after)).toBe(await normalized(before))
  })

  it.each([
    [
      "adding a statement",
      "func f() int {\n\treturn 1\n}",
      "func f() int {\n\tx := 0\n\t_ = x\n\treturn 1\n}",
    ],
    ["renaming an identifier", "func f() int {\n\treturn x\n}", "func f() int {\n\treturn y\n}"],
    ["renaming a parameter", "func f(a int) {}", "func f(b int) {}"],
    ["changing a literal", "func f() int {\n\treturn 1\n}", "func f() int {\n\treturn 2\n}"],
    [
      "changing a byte no UTF-8 sequence takes",
      'func f() {\n\tsave("\\x89PNG")\n}',
      'func f() {\n\tsave("\\x8aPNG")\n}',
    ],
    [
      "a byte-order mark",
      'func f() {\n\tsave("a")\n}',
      'func f() {\n\tsave("\\xef\\xbb\\xbfa")\n}',
    ],
    ["changing an operator", "func f() {\n\tsave(a + b)\n}", "func f() {\n\tsave(a - b)\n}"],
    ["changing a slice's bounds", "func f() {\n\tsave(a[1:])\n}", "func f() {\n\tsave(a[:1])\n}"],
    [
      "regrouping by parentheses",
      "func f() int {\n\treturn a + b*c\n}",
      "func f() int {\n\treturn (a + b) * c\n}",
    ],
    [
      "regrouping against a shift's precedence",
      "func f() int {\n\treturn a << b + c\n}",
      "func f() int {\n\treturn a << (b + c)\n}",
    ],
    [
      "regrouping against associativity",
      "func f() int {\n\treturn a - b - c\n}",
      "func f() int {\n\treturn a - (b - c)\n}",
    ],
    [
      "changing text the parser could not place",
      "func f() {\n\tsave(a b)\n}",
      "func f() {\n\tsave(a c)\n}",
    ],
  ])("%s changes syntax", async (_label, before, after) => {
    expect(await normalized(after)).not.toBe(await normalized(before))
  })

  it.each([
    [
      "a struct's field tag",
      'type f struct {\n\tName string `json:"name"`\n}',
      'type f struct {\n\tName string `json:"full"`\n}',
    ],
    ["a constant's value", "const f = 1", "const f = 2"],
    [
      "the receiver a method names",
      "func (r *Repo) f() {\n\tr.x()\n}",
      "func (s *Repo) f() {\n\ts.x()\n}",
    ],
  ])("%s changes the syntax of a declaration read whole", async (_label, before, after) => {
    const qname = before.startsWith("func (") ? "Repo.f" : "f"

    expect(await normalized(after, qname)).not.toBe(await normalized(before, qname))
  })
})
