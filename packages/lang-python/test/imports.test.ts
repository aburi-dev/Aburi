import type { WrittenImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { parseSource, py } from "./fixtures/python"

async function edgesOf(source: string): Promise<Partial<WrittenImportEdge>[]> {
  const { imports } = await parseSource(source)
  return imports.map(({ line: _, ...edge }) => edge)
}

describe("the import edges a module writes", () => {
  it.each<[string, Partial<WrittenImportEdge>[]]>([
    [
      "import os",
      [
        {
          source: "os",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "os",
          reexports: [{ imported: "*", exported: "os" }],
        },
      ],
    ],
    [
      "import a.b",
      [
        {
          source: "a",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "a",
          reexports: [{ imported: "*", exported: "a" }],
        },
        { source: "a.b", symbols: "*", dynamic: false, namespaceBinding: "a.b" },
      ],
    ],
    [
      "import a.b as m",
      [
        {
          source: "a.b",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "m",
          reexports: [{ imported: "*", exported: "m" }],
        },
      ],
    ],
    [
      "from . import models",
      [
        {
          source: ".",
          symbols: ["models"],
          dynamic: false,
          reexports: [{ imported: "models", exported: "models" }],
        },
        {
          source: "./models",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "models",
          reexports: [{ imported: "*", exported: "models" }],
        },
      ],
    ],
    [
      "from ..core.db import save as store",
      [
        {
          source: "../core/db",
          symbols: ["save as store"],
          dynamic: false,
          reexports: [{ imported: "save", exported: "store" }],
        },
        {
          source: "../core/db/save",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "store",
          reexports: [{ imported: "*", exported: "store" }],
        },
      ],
    ],
    [
      "from ...pkg import *",
      [{ source: "../../pkg", symbols: [], dynamic: false, reexportsAll: true }],
    ],
    ["from __future__ import annotations", []],
    [
      'import importlib\nm = importlib.import_module("app.plugins")',
      [
        {
          source: "importlib",
          symbols: "*",
          dynamic: false,
          namespaceBinding: "importlib",
          reexports: [{ imported: "*", exported: "importlib" }],
        },
        { source: "app.plugins", symbols: "*", dynamic: true },
      ],
    ],
  ])("%j", async (source, edges) => {
    expect(await edgesOf(source)).toEqual(edges)
  })

  it("binds what a function imports for that function alone", async () => {
    const edges = await edgesOf(py("def f():", "    from app import db", "    return db.load()"))

    expect(edges).toEqual([
      { source: "app", symbols: ["db"], dynamic: false, bindsIn: "f" },
      { source: "app.db", symbols: "*", dynamic: false, namespaceBinding: "db", bindsIn: "f" },
    ])
  })

  it.each([
    ["a method", py("class A:", "    def m(self):", "        import os"), "A.m"],
    ["a class body", py("class A:", "    import os"), "A"],
    ["a class nested in a class", py("class A:", "    class B:", "        import os"), "A.B"],
    ["a function nested in a function", py("def f():", "    def g():", "        import os"), "f"],
    ["a class in a function", py("def f():", "    class B:", "        import os"), "f"],
  ])("binds what %s imports in the Symbol whose body holds it", async (_label, source, owner) => {
    expect((await edgesOf(source)).map((edge) => edge.bindsIn)).toEqual([owner])
  })

  it("marks what only a type checker imports as naming no value", async () => {
    const edges = await edgesOf(
      py(
        "from typing import TYPE_CHECKING",
        "if TYPE_CHECKING:",
        "    from app.models import User",
        "else:",
        "    User = None",
      ),
    )

    expect(edges.slice(2)).toEqual([
      { source: "app.models", symbols: ["User"], dynamic: false, typeOnlyLocals: ["User"] },
      {
        source: "app.models.User",
        symbols: "*",
        dynamic: false,
        namespaceBinding: "User",
        typeOnlyLocals: ["User"],
      },
    ])
  })
})
