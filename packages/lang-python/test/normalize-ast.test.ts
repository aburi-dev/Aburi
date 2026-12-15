import { describe, expect, it } from "vitest"
import { normalizeAst } from "../src/index"
import { symbolNamed } from "./fixtures/python"

const normalized = async (source: string, name = "f"): Promise<string> =>
  normalizeAst(await symbolNamed(source, name))

describe("normalizeAst syntax fingerprint contract", () => {
  it.each([
    ["adding a comment", "def f():\n    return 1\n", "def f():\n    # note\n    return 1  # one\n"],
    [
      "a whitespace formatting change",
      "def f(a,b):\n    return a+b\n",
      "def f(a, b):\n    return (\n        a + b\n    )\n",
    ],
    [
      "a line continuation",
      "def f():\n    return a and b\n",
      "def f():\n    return a \\\n        and b\n",
    ],
    ["the quotes around a string", "def f():\n    save('x')\n", 'def f():\n    save("x")\n'],
    [
      "a string's quotes and the escapes they take",
      "def f():\n    save('it\\'s')\n",
      'def f():\n    save("it\'s")\n',
    ],
    ["a trailing comma", "def f():\n    save(a, b)\n", "def f():\n    save(a, b,)\n"],
    [
      "optional semicolons",
      "def f():\n    save(a); save(b);\n",
      "def f():\n    save(a)\n    save(b)\n",
    ],
    [
      "parentheses the grouping does not need",
      "def f():\n    return a * b + c\n",
      "def f():\n    return ((a * b) + c)\n",
    ],
    [
      "parentheses an operator's associativity makes idle",
      "def f():\n    return a - b - c\n",
      "def f():\n    return (a - b) - c\n",
    ],
    [
      "parentheses around a power a sign applies to",
      "def f():\n    return -x ** 2\n",
      "def f():\n    return -(x ** 2)\n",
    ],
    [
      "a number's case and zeros",
      "def f():\n    return 0XFF + 1.50\n",
      "def f():\n    return 0xff + 1.5\n",
    ],
    [
      "parentheses around a conditional assigned",
      "def f():\n    x = a if b else c\n",
      "def f():\n    x = (a if b else c)\n",
    ],
    [
      "parentheses around a conditional argument",
      "def f():\n    raise E(a if c else b)\n",
      "def f():\n    raise E((a if c else b))\n",
    ],
    [
      "parentheses around a for loop's targets",
      "def f(z):\n    for k, v in z:\n        go(k)\n",
      "def f(z):\n    for (k, v) in z:\n        go(k)\n",
    ],
    [
      "parentheses around a context manager",
      "def f(x):\n    with open(x) as h:\n        go(h)\n",
      "def f(x):\n    with (open(x)) as h:\n        go(h)\n",
    ],
    [
      "editing a docstring",
      'def f():\n    """Old."""\n    return 1\n',
      'def f():\n    """New, longer."""\n    return 1\n',
    ],
  ])("%s leaves syntax unchanged", async (_label, before, after) => {
    expect(await normalized(after)).toBe(await normalized(before))
  })

  it.each([
    ["adding a statement", "def f():\n    return 1\n", "def f():\n    x = 0\n    return 1\n"],
    ["renaming an identifier", "def f():\n    return x\n", "def f():\n    return y\n"],
    ["changing a literal", "def f():\n    return 1\n", "def f():\n    return 2\n"],
    ["changing a string's prefix", "def f():\n    return 'x'\n", "def f():\n    return b'x'\n"],
    ["changing an operator", "def f():\n    save(a + b)\n", "def f():\n    save(a - b)\n"],
    ["changing a slice's bounds", "def f(a):\n    return a[1:]\n", "def f(a):\n    return a[:1]\n"],
    [
      "changing a parameter's default",
      "def f(limit=20):\n    return limit\n",
      "def f(limit=10):\n    return limit\n",
    ],
    [
      "making a parameter keyword-only",
      "def f(a, b):\n    return a\n",
      "def f(a, *, b):\n    return a\n",
    ],
    [
      "changing text the parser could not place",
      "def f():\n    save(a b)\n",
      "def f():\n    save(a c)\n",
    ],
    [
      "changing a substitution's format",
      'def f():\n    g(f"{x:.2f}")\n',
      'def f():\n    g(f"{x:.0f}")\n',
    ],
    [
      "changing a format around a nested substitution",
      'def f():\n    g(f"{x:{w}.2f}")\n',
      'def f():\n    g(f"{x:{w}.0f}")\n',
    ],
    [
      "turning a subscript's index into a tuple",
      "def f(a):\n    return a[1]\n",
      "def f(a):\n    return a[1,]\n",
    ],
    [
      "regrouping by parentheses",
      "def f():\n    return a + b * c\n",
      "def f():\n    return (a + b) * c\n",
    ],
    [
      "regrouping against associativity",
      "def f():\n    return a - b - c\n",
      "def f():\n    return a - (b - c)\n",
    ],
    [
      "parenthesizing a sign under a power",
      "def f():\n    return -x ** 2\n",
      "def f():\n    return (-x) ** 2\n",
    ],
    [
      "parenthesizing a comparison in a chain",
      "def f():\n    return a < b < c\n",
      "def f():\n    return (a < b) < c\n",
    ],
    [
      "unwrapping a generator's parentheses into a list",
      "def f(xs):\n    return sum((x for x in xs))\n",
      "def f(xs):\n    return sum([x for x in xs])\n",
    ],
    ...(
      [
        ["a boolean", "(a or b)[0]", "a or b[0]"],
        ["a sum", "(a + b)[0]", "a + b[0]"],
        ["a sign", "(-x)[0]", "-x[0]"],
      ] as const
    ).map(([what, grouped, bare]) => [
      `unwrapping ${what} a subscript reads`,
      `def f():\n    return ${grouped}\n`,
      `def f():\n    return ${bare}\n`,
    ]),
  ])("%s changes syntax", async (_label, before, after) => {
    expect(await normalized(after)).not.toBe(await normalized(before))
  })

  const method = "    def m(self):\n        return 1\n"

  it("leaves syntax unchanged when a class's empty base list goes", async () => {
    expect(await normalized(`class A():\n${method}`, "A")).toBe(
      await normalized(`class A:\n${method}`, "A"),
    )
  })

  it.each([
    ["a type parameter", "class A[T]:"],
    ["a base", "class A(Base):"],
  ])("changes syntax when a class gains %s", async (_label, head) => {
    expect(await normalized(`${head}\n${method}`, "A")).not.toBe(
      await normalized(`class A:\n${method}`, "A"),
    )
  })
})
