import { describe, expect, it } from "vitest"
import { normalizeAst } from "../src/index"
import { symbolNamed } from "./fixtures/python"

const normalized = async (source: string): Promise<string> =>
  normalizeAst(await symbolNamed(source, "f"))

describe("normalizeAst syntax fingerprint contract", () => {
  it.each([
    [
      "S1: adding a comment",
      "def f():\n    return 1\n",
      "def f():\n    # note\n    return 1  # one\n",
    ],
    [
      "S2: a whitespace formatting change",
      "def f(a,b):\n    return a+b\n",
      "def f(a, b):\n    return (\n        a + b\n    )\n",
    ],
    [
      "S2: a line continuation",
      "def f():\n    return a and b\n",
      "def f():\n    return a \\\n        and b\n",
    ],
    ["S2a: the quotes around a string", "def f():\n    save('x')\n", 'def f():\n    save("x")\n'],
    [
      "S2a: a string's quotes and the escapes they take",
      "def f():\n    save('it\\'s')\n",
      'def f():\n    save("it\'s")\n',
    ],
    ["S2b: a trailing comma", "def f():\n    save(a, b)\n", "def f():\n    save(a, b,)\n"],
    [
      "S2c: optional semicolons",
      "def f():\n    save(a); save(b);\n",
      "def f():\n    save(a)\n    save(b)\n",
    ],
    [
      "S2g: parentheses the grouping does not need",
      "def f():\n    return a * b + c\n",
      "def f():\n    return ((a * b) + c)\n",
    ],
    [
      "S2g: parentheses an operator's associativity makes idle",
      "def f():\n    return a - b - c\n",
      "def f():\n    return (a - b) - c\n",
    ],
    [
      "S2g: parentheses around a power a sign applies to",
      "def f():\n    return -x ** 2\n",
      "def f():\n    return -(x ** 2)\n",
    ],
    [
      "S2g: a number's case and zeros",
      "def f():\n    return 0XFF + 1.50\n",
      "def f():\n    return 0xff + 1.5\n",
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
    ["S3: adding a statement", "def f():\n    return 1\n", "def f():\n    x = 0\n    return 1\n"],
    ["S4: renaming an identifier", "def f():\n    return x\n", "def f():\n    return y\n"],
    ["S5: changing a literal", "def f():\n    return 1\n", "def f():\n    return 2\n"],
    ["S5: changing a string's prefix", "def f():\n    return 'x'\n", "def f():\n    return b'x'\n"],
    ["S5a: changing an operator", "def f():\n    save(a + b)\n", "def f():\n    save(a - b)\n"],
    [
      "S5a: changing a slice's bounds",
      "def f(a):\n    return a[1:]\n",
      "def f(a):\n    return a[:1]\n",
    ],
    [
      "S5b: changing a parameter's default",
      "def f(limit=20):\n    return limit\n",
      "def f(limit=10):\n    return limit\n",
    ],
    [
      "S5b: making a parameter keyword-only",
      "def f(a, b):\n    return a\n",
      "def f(a, *, b):\n    return a\n",
    ],
    [
      "S5c: changing text the parser could not place",
      "def f():\n    save(a b)\n",
      "def f():\n    save(a c)\n",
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
  ])("%s changes syntax", async (_label, before, after) => {
    expect(await normalized(after)).not.toBe(await normalized(before))
  })
})
