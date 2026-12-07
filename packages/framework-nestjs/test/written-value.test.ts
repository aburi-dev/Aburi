import { describe, expect, it } from "vitest"
import { readWrittenValue, type WrittenValue } from "../src/written-value"

const OTHER: WrittenValue = { kind: "other" }
const name = (path: string): WrittenValue => ({ kind: "name", path })
const string = (value: string): WrittenValue => ({ kind: "string", value })
const conditional = (consequence: WrittenValue, alternative: WrittenValue): WrittenValue => ({
  kind: "conditional",
  consequence,
  alternative,
})

describe("readWrittenValue", () => {
  it.each<[string, string, WrittenValue]>([
    ["a name", "USER_REPO", name("USER_REPO")],
    ["a dotted path", "tokens.users.REPO", name("tokens.users.REPO")],
    ["a name of non-ASCII letters", "Café", name("Café")],
    ["a double-quoted string, its escapes decoded", String.raw`"a\"bé\u{1F600}"`, string('a"bé😀')],
    ["a single-quoted string", "'legacy'", string("legacy")],
    ["a template that substitutes nothing", "`plain`", string("plain")],
    ["a template that substitutes a value", `\`\${a}-\${ { b: 1 }.b }\``, OTHER],
    [
      "a call of a dotted name",
      'nest.Inject("TOKEN", 1)',
      { kind: "call", callee: "nest.Inject", args: [string("TOKEN"), OTHER] },
    ],
    ["an arrow without parameters", "() => Mailer", { kind: "arrow", body: name("Mailer") }],
    [
      "an arrow with a parameter",
      "(config) => config.x",
      { kind: "arrow", body: name("config.x") },
    ],
    ["an arrow with a block body", "() => { return Mailer }", { kind: "arrow", body: OTHER }],
    [
      "an object of properties, shorthand ones, a spread, a method and a computed key",
      "{ provide: A, useClass, ...rest, useFactory() { return 1 }, [key]: B, 'quoted': C }",
      {
        kind: "object",
        entries: [
          { key: "provide", value: name("A") },
          { key: "useClass", value: name("useClass") },
          { key: null },
          { key: null },
          { key: null },
          { key: "quoted", value: name("C") },
        ],
      },
    ],
    [
      "an array with a spread and a hole",
      "[A, ...shared, , B]",
      {
        kind: "array",
        elements: [name("A"), { kind: "spread", argument: name("shared") }, OTHER, name("B")],
      },
    ],
    ["a name asserted with `!`, `as` and `satisfies`", "A! as unknown satisfies Repo", name("A")],
    ["an array asserted `as const`", "[A] as const", { kind: "array", elements: [name("A")] }],
    [
      "an element asserted with a type whose arguments hold a comma",
      "[{ provide: A } as Provider<B, [C, D]>, E]",
      {
        kind: "array",
        elements: [{ kind: "object", entries: [{ key: "provide", value: name("A") }] }, name("E")],
      },
    ],
    ["a comparison", "a !== B", OTHER],
    ["a conditional", "production ? A : B", conditional(name("A"), name("B"))],
    [
      "a conditional in the other branch of one",
      "a ? [A] : b ? B : C",
      conditional({ kind: "array", elements: [name("A")] }, conditional(name("B"), name("C"))),
    ],
    [
      "a conditional in the first branch of one",
      "a ? b ? A : B : { c: C }",
      conditional(conditional(name("A"), name("B")), {
        kind: "object",
        entries: [{ key: "c", value: name("C") }],
      }),
    ],
    [
      "an arrow whose body is a conditional",
      "() => a ? A : B",
      { kind: "arrow", body: conditional(name("A"), name("B")) },
    ],
    ["a conditional with no second branch", "a ? A", OTHER],
    ["a nullish coalescing", "a ?? A", OTHER],
    ["a call through a chain", "Module.forRoot().providers", OTHER],
    ["a parenthesized name", "(A)", name("A")],
    ["an unclosed array", "[A, B", OTHER],
    ["an unclosed object", "{ provide: A", OTHER],
    ["an unclosed string", '"open', OTHER],
    [
      "a value between comments",
      "/* first */ [A, // the one\n B]",
      { kind: "array", elements: [name("A"), name("B")] },
    ],
    ["nothing", "", OTHER],
  ])("reads %s", (_case, text, value) => {
    expect(readWrittenValue(text)).toEqual(value)
  })
})
