import { describe, expect, it } from "vitest"
import { importsOf } from "./fixtures/ctx"

describe("the edge an import statement makes", () => {
  it.each([
    ["a named import", "import { X } from './y'", [{ source: "./y", symbols: ["X"] }]],
    [
      "an aliased named import",
      "import { A as B } from './x'",
      [{ source: "./x", symbols: ["A as B"] }],
    ],
    [
      "a type-only import, its names marked",
      "import type { X, A as B } from './y'",
      [{ source: "./y", symbols: ["X", "A as B"], typeOnlyLocals: ["X", "B"] }],
    ],
    [
      "a type-only specifier beside a value one, the type's local alone marked",
      "import { type X, type A as B, C } from './y'",
      [{ source: "./y", symbols: ["X", "A as B", "C"], typeOnlyLocals: ["X", "B"] }],
    ],
    [
      "a type-only default import beside named ones, which TypeScript refuses and the grammar reads",
      "import type D, { E } from './y'",
      [{ source: "./y", symbols: ["default as D", "E"], typeOnlyLocals: ["D", "E"] }],
    ],
    [
      "a type-only namespace import",
      "import type * as ns from './y'",
      [{ source: "./y", symbols: "*", namespaceBinding: "ns", typeOnlyLocals: ["ns"] }],
    ],
    [
      "a type-only require-equals",
      "import type m = require('./y')",
      [{ source: "./y", symbols: "*", namespaceBinding: "m", typeOnlyLocals: ["m"] }],
    ],
    [
      "names spelled `type`, which mark nothing",
      "import type, { type as t, type } from './y'",
      [{ source: "./y", symbols: ["default as type", "type as t", "type"] }],
    ],
    [
      "a default import, as the module's `default` under its local name",
      "import Foo from './foo'",
      [{ source: "./foo", symbols: ["default as Foo"] }],
    ],
    [
      "`{ default as Foo }`, spelled as `import Foo` is",
      "import { default as Foo } from './foo'",
      [{ source: "./foo", symbols: ["default as Foo"] }],
    ],
    [
      "names written as strings, by what they spell",
      `import { "foo-bar" as bar, 'a b' as c, "same" as same, type "T-x" as T } from './y'`,
      [
        {
          source: "./y",
          symbols: ["foo-bar as bar", "a b as c", "same", "T-x as T"],
          typeOnlyLocals: ["T"],
        },
      ],
    ],
    [
      'a name written `"default"`, as the default import',
      `import { "default" as Foo } from './foo'`,
      [{ source: "./foo", symbols: ["default as Foo"] }],
    ],
    [
      "names an edge cannot spell, as an import that binds nothing",
      `import { "" as a, " b" as b, "c as d" as e, "*" as f } from './y'`,
      [{ source: "./y", symbols: "*" }],
    ],
    [
      "a default import beside named ones",
      "import Foo, { A, B } from './x'",
      [{ source: "./x", symbols: ["default as Foo", "A", "B"] }],
    ],
    [
      "a namespace import",
      "import * as Y from 'z'",
      [{ source: "z", symbols: "*", namespaceBinding: "Y" }],
    ],
    [
      "a default import beside a namespace one, as one edge each",
      "import Foo, * as Bar from './x'",
      [
        { source: "./x", symbols: ["default as Foo"] },
        { source: "./x", symbols: "*", namespaceBinding: "Bar" },
      ],
    ],
    [
      "a bare side-effect import",
      "import './side-effect'",
      [{ source: "./side-effect", symbols: "*" }],
    ],
    [
      "a re-export",
      "export { X } from './y'",
      [{ source: "./y", symbols: ["X"], reexports: [{ imported: "X", exported: "X" }] }],
    ],
  ])("reads %s", async (_label, source, edges) => {
    const { imports } = await importsOf(source)

    expect(imports).toEqual(edges.map((edge) => ({ ...edge, line: 1, dynamic: false })))
  })

  it("reads a dynamic import() anywhere in the file", async () => {
    const { imports } = await importsOf("async function f(){ return await import('./x') }")

    expect(imports).toEqual([{ source: "./x", symbols: "*", line: 1, dynamic: true }])
  })

  it("puts the edges in source order, whichever pass found them", async () => {
    const { imports } = await importsOf("const m = import('./a')\nimport { B } from './b'")

    expect(imports).toEqual([
      { source: "./a", symbols: "*", line: 1, dynamic: true },
      { source: "./b", symbols: ["B"], line: 2, dynamic: false },
    ])
  })
})

describe("what a module exports through an edge", () => {
  const reexport = (imported: string, exported = imported) => ({ imported, exported })

  it.each<[string, string, object[]]>([
    [
      "a re-export under another name, by the name it is exported as",
      "export { A as B, C } from './m'",
      [{ source: "./m", symbols: ["A", "C"], reexports: [reexport("A", "B"), reexport("C")] }],
    ],
    [
      "a re-export of names written as strings, by what they spell",
      `export { "foo-bar" as fb, foo as "x-y", "both" } from './m'`,
      [
        {
          source: "./m",
          symbols: ["foo-bar", "foo", "both"],
          reexports: [reexport("foo-bar", "fb"), reexport("foo", "x-y"), reexport("both")],
        },
      ],
    ],
    [
      "nothing for a re-export of a name an edge cannot spell",
      `export { "a as b" as c, "" as d, "*" as e, B as "*", A } from './m'`,
      [{ source: "./m", symbols: ["B", "A"], reexports: [reexport("A")] }],
    ],
    [
      "a namespace re-export under a string name",
      `export * as "n-s" from './m'`,
      [{ source: "./m", symbols: "*", reexports: [reexport("*", "n-s")] }],
    ],
    [
      "an import an export clause republishes under a string name",
      `import { A } from './m'\nexport { A as "a-b" }`,
      [{ source: "./m", symbols: ["A"], reexports: [reexport("A", "a-b")] }],
    ],
    [
      "a re-export of the module's default",
      "export { default as A, default } from './m'",
      [
        {
          source: "./m",
          symbols: ["default", "default"],
          reexports: [reexport("default", "A"), reexport("default")],
        },
      ],
    ],
    [
      "a type-only re-export, as no value",
      "export type { T, U as V } from './m'",
      [
        {
          source: "./m",
          symbols: ["T", "U"],
          typeReexports: [reexport("T"), reexport("U", "V")],
        },
      ],
    ],
    [
      "the values of a re-export that mixes in types apart from the types",
      "export { type T, A } from './m'",
      [
        {
          source: "./m",
          symbols: ["T", "A"],
          reexports: [reexport("A")],
          typeReexports: [reexport("T")],
        },
      ],
    ],
    [
      "a namespace re-export, as the whole module under its name",
      "export * as ns from './m'",
      [{ source: "./m", symbols: "*", reexports: [reexport("*", "ns")] }],
    ],
    [
      "every name of the module for `export *`",
      "export * from './m'",
      [{ source: "./m", symbols: "*", reexportsAll: true }],
    ],
    [
      "`export type *`, which exports no value, as the types alone",
      "export type * from './m'",
      [{ source: "./m", symbols: "*", typeReexportsAll: true }],
    ],
    [
      "a namespace `export type *` gives, as no value",
      "export type * as ns from './m'",
      [{ source: "./m", symbols: "*", typeReexports: [reexport("*", "ns")] }],
    ],
    [
      "an import an export clause republishes, under each name it is exported as",
      "import { A } from './m'\nexport { A, A as B }",
      [{ source: "./m", symbols: ["A"], reexports: [reexport("A"), reexport("A", "B")] }],
    ],
    [
      "an import renamed on the way in and out, by the name the module exports it as",
      "import { A as L } from './m'\nexport { L as B }",
      [{ source: "./m", symbols: ["A as L"], reexports: [reexport("A", "B")] }],
    ],
    [
      "a namespace import an export clause republishes",
      "import * as ns from './m'\nexport { ns }",
      [{ source: "./m", symbols: "*", namespaceBinding: "ns", reexports: [reexport("*", "ns")] }],
    ],
    [
      "an import `export default` republishes",
      "import A from './m'\nexport default A",
      [{ source: "./m", symbols: ["default as A"], reexports: [reexport("default")] }],
    ],
    [
      "nothing for an import the module only uses",
      "import { A } from './m'\nexport const b = A",
      [{ source: "./m", symbols: ["A"] }],
    ],
    [
      "an import a type-only export clause names, as no value",
      "import { A } from './m'\nexport type { A }",
      [{ source: "./m", symbols: ["A"], typeReexports: [reexport("A")] }],
    ],
    [
      "a type-only import an unmarked clause exports, as a re-export and as a type",
      "import type { A } from './m'\nimport { type B, C } from './n'\nexport { A, B, C }",
      [
        {
          source: "./m",
          symbols: ["A"],
          typeOnlyLocals: ["A"],
          reexports: [reexport("A")],
          typeReexports: [reexport("A")],
        },
        {
          source: "./n",
          symbols: ["B", "C"],
          typeOnlyLocals: ["B"],
          reexports: [reexport("B"), reexport("C")],
          typeReexports: [reexport("B")],
        },
      ],
    ],
    [
      "an import exported once as a value and once as a type",
      "import { A } from './m'\nexport { A }\nexport { type A as B }",
      [
        {
          source: "./m",
          symbols: ["A"],
          reexports: [reexport("A")],
          typeReexports: [reexport("A", "B")],
        },
      ],
    ],
  ])("records %s", async (_label, source, edges) => {
    const { imports } = await importsOf(source)

    expect(imports).toEqual(
      edges.map((edge) => ({ ...edge, line: expect.any(Number), dynamic: false })),
    )
  })
})

describe("two imports of one module on one line", () => {
  it("collapse into one edge when they name the same symbols in another order", async () => {
    const { imports } = await importsOf("import { A, B } from './x'; import { B, A } from './x'")

    expect(imports).toEqual([{ source: "./x", symbols: ["A", "B"], line: 1, dynamic: false }])
  })

  it.each([
    [
      "a static and a dynamic one",
      "import './x'; const m = import('./x')",
      [
        { source: "./x", symbols: "*", line: 1, dynamic: false },
        { source: "./x", symbols: "*", line: 1, dynamic: true },
      ],
    ],
    [
      "two namespace imports under different names",
      "import * as A from './x'; import * as B from './x'",
      [
        { source: "./x", symbols: "*", line: 1, dynamic: false, namespaceBinding: "A" },
        { source: "./x", symbols: "*", line: 1, dynamic: false, namespaceBinding: "B" },
      ],
    ],
    [
      "a side-effect import and a namespace one",
      "import './x'; import * as N from './x'",
      [
        { source: "./x", symbols: "*", line: 1, dynamic: false },
        { source: "./x", symbols: "*", line: 1, dynamic: false, namespaceBinding: "N" },
      ],
    ],
    [
      "a star re-export and a side-effect import",
      "export * from './x'; import './x'",
      [
        { source: "./x", symbols: "*", line: 1, dynamic: false, reexportsAll: true },
        { source: "./x", symbols: "*", line: 1, dynamic: false },
      ],
    ],
  ])("stay apart as %s", async (_label, source, edges) => {
    expect((await importsOf(source)).imports).toEqual(edges)
  })

  it("stay apart when they are written on two lines", async () => {
    const { imports } = await importsOf("import { A } from './x'\nimport { A } from './x'")

    expect(imports.map((e) => e.line)).toEqual([1, 2])
  })
})
