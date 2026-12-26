import { describe, expect, it } from "vitest"
import { py, symbolNamed, symbolsOf } from "./fixtures/python"

async function declared(source: string): Promise<string[]> {
  return (await symbolsOf(source)).map((symbol) => `${symbol.kind} ${symbol.name}`)
}

describe("what a module declares", () => {
  it.each([
    ["def f(): return 1", ["function f"]],
    ["async def f(): return 1", ["function f"]],
    ["class A:\n    pass", ["class A"]],
    ["class A:\n    def m(self): return 1", ["class A", "method A.m"]],
    ["class A:\n    def __init__(self): self.x = 1", ["class A", "constructor A.__init__"]],
    ["class A:\n    @staticmethod\n    def m(): return 1", ["class A", "method A.m"]],
    ["class A:\n    @classmethod\n    def m(cls): return 1", ["class A", "method A.m"]],
    [
      "class A:\n    class B:\n        def m(self): return 1",
      ["class A", "class A.B", "method A.B.m"],
    ],
    ["f = lambda x: x + 1", ["function f"]],
    ["X = 1", ["variable X"]],
    ["X: int = 1", ["variable X"]],
    ["from typing import Final\nX: Final = 1", ["const X"]],
    ["from typing import TypeAlias\nIds: TypeAlias = list[int]", ["type Ids"]],
    ["type Ids = list[int]", ["type Ids"]],
    ["from enum import Enum\nclass E(Enum):\n    A = 1", ["enum E"]],
    ["import enum\nclass E(enum.IntFlag):\n    A = 1", ["enum E"]],
    [
      "from typing import Protocol\nclass P(Protocol):\n    def m(self) -> int: ...",
      ["interface P", "method P.m"],
    ],
    ["from typing_extensions import TypedDict\nclass T(TypedDict):\n    a: int", ["interface T"]],
    ["a, b = 1, 2", ["variable a", "variable b", "module <module>"]],
    ["handler = REGISTRY['h'] = make()", ["variable handler"]],
    ["a = b, (c, *d) = make()", ["variable a", "variable b", "variable c", "variable d"]],
    ["a = a, b = make()", ["variable a", "variable b"]],
    ["print(1)", ["module <module>"]],
  ])("reads %j as %j", async (source, expected) => {
    expect((await declared(source)).sort()).toEqual([...expected].sort())
  })

  it.each([
    ["def outer():\n    def inner(): return 1\n    return inner()", ["function outer"]],
    ["def outer():\n    class Local: pass\n    return Local()", ["function outer"]],
    ["__all__ = ['f']\ndef f(): return 1", ["function f"]],
    ["__all__ = ['f']\n__all__.extend(['g'])\ndef f(): return 1", ["function f"]],
    ["class Enum: pass\nclass E(Enum):\n    A = 1", ["class Enum", "class E"]],
  ])("declares nothing it cannot reach by name in %j", async (source, expected) => {
    expect((await declared(source)).sort()).toEqual([...expected].sort())
  })

  it("finds declarations nested in a module's compound statements", async () => {
    const source = py(
      "try:",
      "    import fast as impl",
      "    def run(): return impl.go()",
      "except ImportError:",
      "    def run(): return None",
      "if True:",
      "    class A: pass",
    )

    expect((await declared(source)).sort()).toEqual(["class A", "function run", "module <module>"])
  })
})

describe("the rationale a declaration carries", () => {
  it.each([
    ["def f(): return 1", "f", ["python:function-definition"]],
    ["class A:\n    def m(self): return 1", "A.m", ["python:method-definition"]],
    [
      "class A:\n    @staticmethod\n    def m(): return 1",
      "A.m",
      ["python:method-definition", "python:static-method"],
    ],
    [
      "class A:\n    @classmethod\n    def m(cls): return 1",
      "A.m",
      ["python:method-definition", "python:class-method"],
    ],
    [
      "class A:\n    @property\n    def p(self): return 1",
      "A.p",
      ["python:method-definition", "python:property", "accessor-declaration"],
    ],
    ...["abstractproperty", "classproperty", "declared_attr", "hybrid_property"].map(
      (descriptor): [string, string, string[]] => [
        `class A:\n    @${descriptor}\n    def p(self): return 1`,
        "A.p",
        ["python:method-definition", "python:property", "accessor-declaration"],
      ],
    ),
    ["f = lambda: 1", "f", ["python:lambda-assignment"]],
    ["X = 1", "X", ["python:assignment"]],
    ["X: int = 1", "X", ["python:annotated-assignment"]],
    ["a, b = 1, 2", "a", ["python:unpacked-assignment"]],
    ["type T = int", "T", ["python:type-alias"]],
    ["from typing import TypeAlias\nT: TypeAlias = int", "T", ["python:type-alias"]],
    [
      "from typing import overload\n@overload\ndef f(x: int) -> int: ...\ndef f(x): return x",
      "f",
      ["python:function-definition", "python:overload", "python:declaration-merged"],
    ],
    [
      "from enum import Enum\nclass E(Enum):\n    A = 1",
      "E",
      ["python:class-definition", "python:enum"],
    ],
    ["print(1)", "<module>", ["python:module-scope"]],
    [
      "from abc import ABC, abstractmethod\nclass A(ABC):\n    @abstractmethod\n    def m(self): ...",
      "A.m",
      ["python:method-definition", "abstract-declaration"],
    ],
  ])("%j gives %s %j", async (source, qname, expected) => {
    expect((await symbolNamed(source, qname)).derivedBy).toEqual(expected)
  })
})

describe("one name declared more than once", () => {
  it("is one Symbol led by the implementation an overload set ends with", async () => {
    const source = py(
      "from typing import overload",
      "@overload",
      "def f(x: int) -> int: ...",
      "@overload",
      "def f(x: str) -> str: ...",
      "def f(x):",
      "    return x",
    )

    const f = await symbolNamed(source, "f")

    expect(f.source.startLine).toBe(6)
    expect(f.mergedDeclarations).toHaveLength(2)
    expect(f.derivedBy).toContain("python:declaration-merged")
    expect(f.signature).toMatchObject({
      inputs: [{ name: "x", type: "" }],
      overloads: [
        { inputs: [{ name: "x", type: "int" }], outputs: ["int"] },
        { inputs: [{ name: "x", type: "str" }], outputs: ["str"] },
      ],
    })
  })

  it("carries the overloads beside the last of a stub file's, and none of a redefinition", async () => {
    const stubs = py(
      "from typing import overload",
      "@overload",
      "def f(x: int) -> int: ...",
      "@overload",
      "def f(x: str) -> str: ...",
    )
    const redefined = py("def f(x: int): ...", "def f(x: str): ...")

    expect((await symbolNamed(stubs, "f")).signature).toMatchObject({
      inputs: [{ name: "x", type: "str" }],
      overloads: [{ inputs: [{ name: "x", type: "int" }] }],
    })
    expect((await symbolNamed(redefined, "f")).signature).not.toHaveProperty("overloads")
  })

  it("is led by a property's getter, whatever order its setter is written in", async () => {
    const source = py(
      "class A:",
      "    @property",
      "    def v(self): return self._v",
      "    @v.setter",
      "    def v(self, value): self._v = value",
    )

    const v = await symbolNamed(source, "A.v")

    expect(v.source.startLine).toBe(2)
    expect(v.mergedDeclarations).toHaveLength(1)
  })

  it("is led by the last of two plain definitions, since that is the one the name ends up bound to", async () => {
    const source = py("def f():", "    return 1", "def f():", "    return 2")

    expect((await symbolNamed(source, "f")).source.startLine).toBe(3)
  })
})

describe("what a module variable holds", () => {
  it.each([
    ["user = User()", { valueType: "User" }],
    ["user: Final = User()", { valueType: "User" }],
    ["user: Repo = make()", { valueType: "Repo" }],
    ["user = make()", { valueCall: { target: "make", line: 1 } }],
    ["user = clients.make()", { valueCall: { target: "clients.make", line: 1 } }],
    ["user = make", {}],
  ])("reads %j as %j", async (source, held) => {
    const { valueType, valueCall } = await symbolNamed(source, "user")

    expect({
      ...(valueType === undefined ? {} : { valueType }),
      ...(valueCall === undefined ? {} : { valueCall }),
    }).toEqual(held)
  })
})

describe("a declaration's visibility", () => {
  it.each([
    ["def f(): pass", "f", "public"],
    ["def _f(): pass", "_f", "internal"],
    ["def __f__(): pass", "__f__", "public"],
    ["__all__ = ['g']\ndef f(): pass\ndef g(): pass", "f", "internal"],
    ["__all__ = ['_g']\ndef _g(): pass", "_g", "public"],
    ["__all__ = ['a']\n__all__ += ['f']\ndef f(): pass", "f", "public"],
    ["__all__ = ['a']\n__all__.extend(['f'])\ndef f(): pass", "f", "public"],
    ["__all__ = ['a']\n__all__.append('f')\ndef f(): pass", "f", "public"],
    ["__all__ = names()\ndef _f(): pass", "_f", "internal"],
    ["__all__ = 'g', 'h'\ndef f(): pass", "f", "internal"],
    ["__all__ = ['f', 'g']\n__all__.remove('f')\ndef f(): pass", "f", "internal"],
    [
      "__all__ = ['a']\ntry:\n    from ._fast import f\n    __all__ += ['f']\nexcept ImportError:\n    pass\ndef f(): pass",
      "f",
      "public",
    ],
    ["if True:\n    __all__ = ['g']\ndef f(): pass", "f", "internal"],
    ["__all__ = ['f']\nif True:\n    __all__.extend(names())\ndef g(): pass", "g", "public"],
    ["class A:\n    def m(self): pass", "A.m", "public"],
    ["class A:\n    def _m(self): pass", "A._m", "protected"],
    ["class A:\n    def __m(self): pass", "A.__m", "private"],
    ["class A:\n    def __eq__(self, o): pass", "A.__eq__", "public"],
  ])("%j gives %s %s", async (source, qname, visibility) => {
    expect((await symbolNamed(source, qname)).visibility).toBe(visibility)
  })
})

describe("what a class says about itself", () => {
  it("names its first base as its superclass and every base as what it implements", async () => {
    const source = py(
      "from typing import Generic, TypeVar",
      "T = TypeVar('T')",
      "class Base: pass",
      "class Mixin: pass",
      "class A(Base, Mixin, Generic[T]):",
      "    def own(self): pass",
      "    def _hidden(self): pass",
    )

    const a = await symbolNamed(source, "A")

    expect(a).toMatchObject({
      superclass: "Base",
      interfaces: ["Base", "Mixin"],
      instanceMembers: ["_hidden", "own"],
    })
  })

  it.each([
    [
      "the name as the module reads it, though only a function binds it",
      ["def make():", "    class Base: pass", "    return Base", "class A(Base): pass"],
      "A",
      "Base",
    ],
    [
      "no superclass where the body of a class around it binds the name",
      ["class Base: pass", "class Outer:", "    Base = make()", "    class Inner(Base): pass"],
      "Outer.Inner",
      undefined,
    ],
    [
      "the module's class from a class nested in another",
      ["class Base: pass", "class Outer:", "    class Inner(Base): pass"],
      "Outer.Inner",
      "Base",
    ],
  ])("names %s", async (_label, lines, name, superclass) => {
    expect((await symbolNamed(py(...lines), name)).superclass).toBe(superclass)
  })

  it("lists the fields its body and its methods' assignments to self declare", async () => {
    const source = py(
      "class A:",
      "    kind: str = 'a'",
      "    def __init__(self, repo: Repo):",
      "        self.repo = repo",
      "        self.count = 0",
      "        self.count = 1",
    )

    const fields = (await symbolNamed(source, "A")).fields?.map((field) => field.name)

    expect(fields).toEqual(["kind", "repo", "count"])
  })

  it("lists a name annotated without a value as a field, and as no member it hides a base's by", async () => {
    const source = py(
      "class Base: pass",
      "class A(Base):",
      "    save: object",
      "    def __init__(self):",
      "        self.repo: Repo",
      "        self.count = 0",
    )

    const a = await symbolNamed(source, "A")

    expect(a.fields?.map((field) => field.name)).toEqual(["save", "repo", "count"])
    expect(a.instanceMembers).toEqual(["__init__", "count"])
  })
})
