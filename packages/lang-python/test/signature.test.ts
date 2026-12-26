import { describe, expect, it } from "vitest"
import { py, symbolNamed } from "./fixtures/python"

async function signatureOf(source: string, qname: string) {
  const { signature } = await symbolNamed(source, qname)
  if (signature === null) throw new Error(`${qname} has no signature`)
  return signature
}

describe("a function's signature", () => {
  it("reads each parameter's name, type, default and spread", async () => {
    const signature = await signatureOf(
      py(
        "def f(a: int, b='x', *args: str, key: bool = False, **rest) -> list[int]:",
        "    return []",
      ),
      "f",
    )

    expect(signature).toMatchObject({
      inputs: [
        { name: "a", type: "int" },
        { name: "b", type: "", optional: true },
        { name: "args", type: "str", rest: true },
        { name: "key", type: "bool", optional: true, keywordOnly: true },
        { name: "rest", type: "", rest: true, keywordOnly: true },
      ],
      outputs: ["list[int]"],
      async: false,
      generator: false,
    })
  })

  it.each([
    ["def f(a, *, b, c=1): pass", ["b", "c"]],
    ["def f(a, *args, b): pass", ["b"]],
    ["def f(a, *args: int, b): pass", ["b"]],
    ["def f(a, /, b): pass", []],
    ["def f(a, *args): pass", []],
    ["def f(a, **kw: int): pass", ["kw"]],
    ["f = lambda a, *, b: a", ["b"]],
  ])("marks the parameters no argument reaches by position in %j", async (source, names) => {
    const { inputs } = await signatureOf(py(source), "f")

    expect(inputs.filter((input) => input.keywordOnly).map((input) => input.name)).toEqual(names)
  })

  it.each([
    ["def m(self, a): pass", "A.m", ["a"]],
    ["@classmethod\n    def m(cls, a): pass", "A.m", ["a"]],
    ["@staticmethod\n    def m(a): pass", "A.m", ["a"]],
    ["def m(*args, **kw): pass", "A.m", ["args", "kw"]],
    ["def m(*args: object): pass", "A.m", ["args"]],
    ["m = lambda self, a: a", "A.m", ["a"]],
  ])("leaves out the receiver a method is bound to in %j", async (method, qname, names) => {
    const signature = await signatureOf(py("class A:", `    ${method}`), qname)

    expect(signature.inputs.map((input) => input.name)).toEqual(names)
  })

  it("says it is async or a generator", async () => {
    const source = py(
      "async def a(): return 1",
      "def g():",
      "    yield 1",
      "def outer():",
      "    def inner():",
      "        yield 1",
      "    return inner",
    )

    expect(await signatureOf(source, "a")).toMatchObject({ async: true, generator: false })
    expect(await signatureOf(source, "g")).toMatchObject({ async: false, generator: true })
    expect(await signatureOf(source, "outer")).toMatchObject({ generator: false })
  })

  it("writes out the type parameters it declares", async () => {
    const source = py("def first[T: int, *Ts, **P](xs: list[T]) -> T:", "    return xs[0]")

    expect((await signatureOf(source, "first")).typeParameters).toEqual(["T: int", "*Ts", "**P"])
  })
})

describe("what a function says it throws", () => {
  it("is every exception it raises by a name it does not bind itself, sorted", async () => {
    const source = py(
      "def f(x):",
      "    if x == 1: raise ValueError('one')",
      "    if x == 2: raise errors.NotFound",
      "    error = KeyError(x)",
      "    raise error",
    )

    expect((await signatureOf(source, "f")).throws).toEqual(
      ["ValueError", "errors.NotFound"].sort(),
    )
  })

  it.each([
    [
      "Google",
      [
        '    """Load it.',
        "",
        "    Raises:",
        "        KeyError: when missing.",
        "        OSError: on a read failure.",
        '    """',
      ],
    ],
    [
      "NumPy",
      [
        '    """Load it.',
        "",
        "    Raises",
        "    ------",
        "    KeyError",
        "        when missing.",
        "    OSError",
        '    """',
      ],
    ],
    [
      "Sphinx",
      [
        '    """Load it.',
        "",
        "    :raises KeyError: when missing.",
        "    :raises OSError: on a read failure.",
        '    """',
      ],
    ],
  ])("includes what a %s-style docstring documents", async (_style, docstring) => {
    const source = py("def load():", ...docstring, "    return read()")

    expect((await signatureOf(source, "load")).throws).toEqual(["KeyError", "OSError"])
  })
})

describe("what a function returns", () => {
  it.each([
    ["def f() -> User:\n    return make()", { type: "User" }],
    ["def f():\n    return User(1)", { type: "User" }],
    ["def f():\n    return make()", { call: { target: "make", line: 2 } }],
    ["class A:\n    def f(self) -> Self:\n        return self", { self: true }],
    ["class A:\n    def f(self):\n        return self", { self: true }],
    ["class A:\n    @classmethod\n    def f(cls):\n        return cls(1)", { self: true }],
    ["class A:\n    @classmethod\n    def f(klass):\n        return (klass)()", { self: true }],
    ["class A:\n    def f(self):\n        return self(1)", { call: { target: "self", line: 3 } }],
    [
      "class A:\n    @classmethod\n    def f(cls):\n        cls = pick()\n        return cls()",
      { call: { target: "cls", line: 5 } },
    ],
    [
      "class User: pass\ndef f() -> User:\n    from b import User\n    return make(User)",
      { type: "User" },
    ],
  ])("reads %j as %j", async (source, returns) => {
    const qname = source.startsWith("class A") ? "A.f" : "f"

    expect((await symbolNamed(source, qname)).returns).toEqual(returns)
  })

  it.each([
    ["async def f() -> User:\n    return User()", "f"],
    ["def f():\n    yield User()", "f"],
    ["def f(flag):\n    if flag:\n        return A()\n    return B()", "f"],
    ["class User: pass\ndef f():\n    from b import User\n    return User()", "f"],
    ["def f():\n    class User: pass\n    return User()", "f"],
  ])("reads nothing for %j", async (source, qname) => {
    expect((await symbolNamed(source, qname)).returns).toBeUndefined()
  })
})
