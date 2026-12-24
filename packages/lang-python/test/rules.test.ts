import { noopRegistry } from "@aburi/test-support"
import type { VocabRegistry } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { py, rulesOf, walkOf } from "./fixtures/python"

type RuleRow = [type: string, text: string | null]

async function rulesIn(...body: string[]): Promise<RuleRow[]> {
  const rules = await rulesOf(py("def f(x, items):", ...body.map((line) => `    ${line}`)), "f")
  return rules.map((rule) => [
    rule.type === "loop" ? `loop ${rule.loopKind}` : rule.type,
    rule.condition ?? rule.what ?? rule.expr ?? null,
  ])
}

describe("the rules a body states", () => {
  it.each<[string, string[], RuleRow[]]>([
    [
      "a guard that raises",
      ["if not x:", "    raise ValueError('x')", "return 1"],
      [
        ["guard", "not x"],
        ["throw", 'ValueError("x")'],
      ],
    ],
    ["a guard that returns", ["if x is None:", "    return", "go()"], [["guard", "x is None"]]],
    [
      "a guard that exits the process",
      ["import sys", "if x:", "    sys.exit(1)", "go()"],
      [["guard", "x"]],
    ],
    [
      "a guard that continues the loop around it",
      ["for item in items:", "    if not item:", "        continue", "    go(item)"],
      [
        ["loop for", "item in items"],
        ["guard", "not item"],
      ],
    ],
    [
      "a guard that breaks out of the loop around it",
      ["while x:", "    if x > 9:", "        break", "    x = go()"],
      [
        ["loop while", "x"],
        ["guard", "x > 9"],
      ],
    ],
    [
      "a guard that breaks from the else of a loop inside it",
      [
        "while x:",
        "    if x > 9:",
        "        for item in items:",
        "            go(item)",
        "        else:",
        "            break",
        "    x = go()",
      ],
      [
        ["loop while", "x"],
        ["guard", "x > 9"],
        ["loop for", "item in items"],
      ],
    ],
    [
      "a branch whose break leaves only a loop inside it",
      ["if x:", "    for item in items:", "        break", "go()"],
      [
        ["branch", "x"],
        ["loop for", "item in items"],
      ],
    ],
    ["a branch", ["if x:", "    go()", "else:", "    stop()"], [["branch", "x"]]],
    [
      "a branch and its elif",
      ["if x > 1:", "    go()", "elif x < 0:", "    stop()"],
      [
        ["branch", "x > 1"],
        ["branch", "x < 0"],
      ],
    ],
    [
      "a raise with its cause left out",
      ["raise KeyError(x) from None"],
      [["throw", "KeyError(x)"]],
    ],
    ["a bare re-raise", ["try:", "    go()", "except Exception:", "    raise"], [["try", null]]],
    [
      "a bare raise outside an except clause",
      ["if x is None:", "    raise"],
      [
        ["guard", "x is None"],
        ["throw", ""],
      ],
    ],
    ["a for loop", ["for item in items:", "    go(item)"], [["loop for", "item in items"]]],
    ["a while loop", ["while x:", "    x = go()"], [["loop while", "x"]]],
    [
      "a match with its cases",
      ["match x:", "    case 1 | 2:", "        go()", "    case str() if x:", "        stop()"],
      [
        ["match", "x"],
        ["case", "1 | 2"],
        ["case", "str() if x"],
      ],
    ],
    ...(
      [
        ["(x or items)[0]", "(x or items)[0]"],
        ["(x + 1)[0]", "(x + 1)[0]"],
        ["(-x)[0]", "(-x)[0]"],
        ["(x.y)[0]", "x.y[0]"],
      ] as const
    ).map(([written, read]): [string, string[], RuleRow[]] => [
      `a branch on ${written}`,
      [`if ${written}:`, "    go()", "else:", "    stop()"],
      [["branch", read]],
    ]),
    ["an assert", ["assert x > 0, 'positive'"], [["guard", "assert x > 0"]]],
    ["a returned expression", ["return x + 1"], [["return", "x + 1"]]],
    [
      "a returned f-string, its doubled braces as written",
      ['return f"{{x}}={x}"'],
      [["return", 'f"{{x}}={x}"']],
    ],
  ])("%s", async (_label, body, expected) => {
    expect(await rulesIn(...body)).toEqual(expected)
  })

  it.each([
    ["a run of spaces", "'a   b'", String.raw`"a \u0020\u0020b"`],
    [
      "a run of spaces after a line break it escapes",
      String.raw`"a\n  b"`,
      String.raw`"a\n \u0020b"`,
    ],
    ["a run of spaces in bytes", "b'a  b'", String.raw`b"a \x20b"`],
    ["bytes no reader can see", String.raw`b"\xA0\x00\t"`, String.raw`b"\xa0\x00\t"`],
    [
      "characters no reader can see",
      String.raw`"\xa0\u200b\U000e0001\b"`,
      String.raw`"\u00a0\u200b\U000e0001\b"`,
    ],
    ["the lines it is laid out over", '"""a\n    b  c\n"""', String.raw`"a\n b \u0020c\n"`],
    ["a line it continues", '"a\\\n  b"', String.raw`"a \u0020b"`],
  ])("writes in one spelling %s of a literal", async (_label, literal, spelled) => {
    expect(await rulesIn(`return x + ${literal}`)).toEqual([["return", `x + ${spelled}`]])
  })

  it("states nothing for a guard whose raise sits in a function it only defines", async () => {
    const rules = await rulesIn("if x:", "    def later():", "        raise ValueError()", "go()")

    expect(rules[0]).toEqual(["branch", "x"])
  })

  it("prefixes an async for loop's header", async () => {
    const rules = await rulesOf(
      py("async def f(stream):", "    async for chunk in stream:", "        go(chunk)"),
      "f",
    )

    expect(rules.map((rule) => rule.condition)).toEqual(["async chunk in stream"])
  })

  it("leaves a returned call to the calls the body records", async () => {
    expect(await rulesIn("return go(x)")).toEqual([])
  })
})

describe("a guard through a call a plugin declares never returns", () => {
  const declaring: VocabRegistry = {
    ...noopRegistry,
    isExitCall: (module, exported) => module === "flask" && exported === "abort",
  }
  const ifRules = async (imported: string, call: string, registry = declaring) => {
    const source = py(imported, "def f(x):", "    if not x:", `        ${call}`, "    go()")
    const { rules } = await walkOf(source, "f", registry)
    return rules.map((rule) => [rule.type, rule.condition])
  }

  it.each([
    ["a from-import", "from flask import abort", "abort(404)"],
    ["an aliased from-import", "from flask import abort as deny", "deny(404)"],
    ["a member of the module", "import flask", "flask.abort(404)"],
  ])("guards through %s", async (_label, imported, call) => {
    expect(await ifRules(imported, call)).toEqual([["guard", "not x"]])
  })

  it.each([
    ["a name of another module", "from other import abort", "abort(404)", declaring],
    ["a call no plugin declares", "from flask import abort", "abort(404)", noopRegistry],
  ])("branches through %s", async (_label, imported, call, registry) => {
    expect(await ifRules(imported, call, registry)).toEqual([["branch", "not x"]])
  })
})

describe("the rules a declaration without a body states", () => {
  it("is the value a module variable holds", async () => {
    const rules = await rulesOf(py("LIMIT = 10 * 2"), "LIMIT")

    expect(rules.map((rule) => [rule.type, rule.expr])).toEqual([["value", "10 * 2"]])
  })

  it.each([
    [
      "a frozen set's elements, a computed one aside",
      'ROLES = frozenset([\n    "owner",  # everything\n    "guest",\n    role_of(user),\n])',
      ['"owner"', '"guest"'],
    ],
    ["a set's elements", 'ROLES: set[str] = set(("a", "b"))', ['"a"', '"b"']],
    ["a set's characters", 'VOWELS = frozenset("aeiou")', ['"aeiou"']],
    [
      "a read-only mapping's entries",
      'LIMITS = types.MappingProxyType(dict({"a": 1, **BASE}))',
      ['"a": 1', "**BASE"],
    ],
    ["a mapping's keywords", "LIMITS = dict(editor=10, owner=100)", ["editor=10", "owner=100"]],
    ["an ordered mapping's keywords", "LIMITS = OrderedDict(editor=10)", ["editor=10"]],
    [
      "a literal that holds a collection",
      'ROLES = {"a": frozenset({1}), "b": ()}',
      ['{"a": frozenset({1}), "b": ()}'],
    ],
    ["nothing of a collection built from a name", "ROLES = frozenset(BASE)", []],
    ["nothing of a comprehension's", "ROLES = frozenset([r.name for r in BASE])", []],
    ["nothing of an empty collection", "ROLES = set()", []],
    ["nothing of another class's literal", 'ROLES = Roles(["a"])', []],
    ["a collection named through its module", 'ROLES = collections.deque(["a"])', ['"a"']],
    ["nothing of a method named as a collection", 'HITS = registry.list(["a", "b"])', []],
    ["nothing of such a method's keywords", "CONFIG = settings.dict(exclude_none=True)", []],
    ["nothing of a bound a collection is given", "RECENT = deque(maxlen=5)", []],
  ])("is %s", async (_label, source, values) => {
    const rules = await rulesOf(source, source.slice(0, source.search(/[ :]/)))

    expect(rules.map((rule) => [rule.type, rule.expr])).toEqual(
      values.map((value) => ["value", value]),
    )
  })

  it("is each value an enum declares", async () => {
    const rules = await rulesOf(
      py("from enum import Enum", "class Color(Enum):", "    RED = 1", "    BLUE = 2"),
      "Color",
    )

    expect(rules.map((rule) => rule.expr)).toEqual(["RED = 1", "BLUE = 2"])
  })
})
