import { compareShapeMembers } from "@aburi/core"
import { makeExtractionCtx } from "@aburi/test-support"
import type { ShapeMember } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifySymbolDropHint, describeShape } from "../src/index"
import { DEFAULT_PATH, py, symbolNamed } from "./fixtures/python"

async function hintOf(source: string, qname: string) {
  const symbol = await symbolNamed(source, qname)
  return classifySymbolDropHint(symbol, makeExtractionCtx(DEFAULT_PATH, source))
}

const member = (name: string, text: string = name): ShapeMember => ({ name, text })

/** The shape as the core records it: in name order, then text order. */
async function shapeOf(source: string, qname: string): Promise<ShapeMember[] | null> {
  const symbol = await symbolNamed(source, qname)
  const shape = describeShape(symbol, makeExtractionCtx(DEFAULT_PATH, source))
  return shape === null ? null : [...shape].sort(compareShapeMembers)
}

describe("the declarations a scan drops", () => {
  it.each([
    [
      "a class of annotated fields",
      py("class A:", "    id: int", "    name: str = ''"),
      "A",
      "pure DTO",
    ],
    [
      "a dataclass",
      py("from dataclasses import dataclass", "@dataclass", "class A:", "    id: int"),
      "A",
      "pure DTO",
    ],
    [
      "a class of constants",
      py("class Codes:", "    OK = 200", "    MISSING = 404"),
      "Codes",
      "pure constants",
    ],
    ["a function of nothing but pass", py("def f():", "    pass"), "f", "empty body"],
    ["a function of an ellipsis", py("def f(): ..."), "f", "empty body"],
    ["a function of a docstring", py("def f():", '    """Nothing yet."""'), "f", "empty body"],
    [
      "a constructor of nothing but pass",
      py("class A:", "    def __init__(self):", "        pass"),
      "A.__init__",
      "empty body",
    ],
    [
      "one of a class whose only base is `object`",
      py("class A(object, metaclass=Meta):", "    def __init__(self): ..."),
      "A.__init__",
      "empty body",
    ],
  ])("%s", async (_label, source, qname, reason) => {
    expect((await hintOf(source, qname))?.reason).toBe(reason)
  })

  it.each([
    [
      "a class with a method",
      py("class A:", "    id: int", "    def m(self): return self.id"),
      "A",
    ],
    ["a function that raises", py("def f():", "    raise NotImplementedError"), "f"],
    ["a function whose default calls", py("def f(at=now()):", "    pass"), "f"],
    [
      "a constructor that assigns",
      py("class A:", "    def __init__(self, id):", "        self.id = id"),
      "A.__init__",
    ],
    [
      "an empty constructor that takes an argument",
      py("class A:", "    def __init__(self, id): pass"),
      "A.__init__",
    ],
    [
      "an empty constructor that stands in for an inherited one",
      py("class A(Base):", "    def __init__(self): pass"),
      "A.__init__",
    ],
    [
      "one standing in for what a call gives, under a condition",
      py("class A(base_of(1)):", "    if FAST:", "        def __init__(self): pass"),
      "A.__init__",
    ],
  ])("keeps %s", async (_label, source, qname) => {
    expect(await hintOf(source, qname)).toBeNull()
  })

  it("keeps a class a framework answers requests with, which its attributes alone configure", async () => {
    const source = py("class Users(ViewSet):", "    page_size = 50")
    const symbol = await symbolNamed(source, "Users")
    const ctx = makeExtractionCtx(DEFAULT_PATH, source)

    expect(classifySymbolDropHint(symbol, ctx)?.reason).toBe("pure constants")
    expect(
      classifySymbolDropHint({ ...symbol, extKind: "framework:django:viewset" }, ctx),
    ).toBeNull()
  })

  it("keeps an abstract method, which a subclass's call resolves through", async () => {
    const source = py(
      "from abc import ABC, abstractmethod",
      "class Store(ABC):",
      "    @abstractmethod",
      "    def save(self): ...",
    )

    expect(await hintOf(source, "Store.save")).toBeNull()
  })
})

describe("a data model's shape", () => {
  it("is each field as written, with its decorators, bases and class keywords", async () => {
    const source = py(
      "from dataclasses import dataclass",
      "@dataclass(frozen=True)",
      "class User(Base, metaclass=Meta):",
      "    id: int",
      "    name: str = 'anon'  # shown",
    )

    expect(await shapeOf(source, "User")).toEqual([
      member("@", "@dataclass(frozen=True)"),
      member("extends", "extends Base"),
      member("id", "id: int"),
      member("metaclass", "metaclass=Meta"),
      member("name", 'name: str = "anon"'),
    ])
  })

  it("is each member and base a Protocol writes", async () => {
    const source = py(
      "from typing import Protocol",
      "class Repo(Protocol):",
      "    url: str",
      "    def save(self, item: Item) -> None: ...",
    )

    expect(await shapeOf(source, "Repo")).toEqual([
      member("extends", "extends Protocol"),
      member("save", "def save(self, item: Item) -> None"),
      member("url", "url: str"),
    ])
  })

  it.each([
    [
      py("type Id = int | (str | None)"),
      "Id",
      [member("None", "| None"), member("int", "| int"), member("str", "| str")],
    ],
    [
      py("from typing import TypeAlias", "Ids: TypeAlias = list[int]"),
      "Ids",
      [member("=", "= list[int]")],
    ],
  ])("is a type alias's constituents in %j", async (source, qname, shape) => {
    expect(await shapeOf(source, qname)).toEqual(shape)
  })

  it("is nothing for a class with behaviour", async () => {
    expect(await shapeOf(py("class A:", "    def m(self): return 1"), "A")).toBeNull()
  })
})
