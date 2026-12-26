import type { ImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { importsOf } from "./fixtures/ctx"

describe("import-equals-require binds the module object", () => {
  it.each([
    ["the plain form", "import x = require('./mod')", "src/a.ts"],
    [
      "the CommonJS extension it is the ordinary form for",
      "import x = require('./mod')",
      "src/a.cts",
    ],
  ])(
    "as a static namespace edge carrying the local binding, in %s",
    async (_label, source, path) => {
      const { imports, errors } = await importsOf(source, path)

      expect(imports).toEqual([
        { source: "./mod", symbols: "*", line: 1, dynamic: false, namespaceBinding: "x" },
      ])
      expect(errors).toEqual([])
    },
  )

  it("says nothing about an alias that renames a local namespace", async () => {
    const { imports, errors } = await importsOf("import x = A.B.C")

    expect(imports).toEqual([])
    expect(errors).toEqual([])
  })

  it.each([
    ["a concatenation whose first operand is a literal", `import x = require("a" + b)`],
    ["a concatenation whose second operand is a literal", `import x = require(b + "./real")`],
    ["a second argument", "import x = require('./m', 'y')"],
    ["a nested call", "import x = require(f('./m'))"],
  ])("refuses a clause that did not parse — %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source)

    expect(imports).toEqual([])
    expect(errors.some((e) => e.message === "syntax error")).toBe(true)
  })

  it("keeps a require-equals beside an ordinary import, in source order", async () => {
    const { imports } = await importsOf("import { A } from './a'\nimport b = require('./b')")

    expect(imports).toEqual([
      { source: "./a", symbols: ["A"], line: 1, dynamic: false },
      { source: "./b", symbols: "*", line: 2, dynamic: false, namespaceBinding: "b" },
    ])
  })
})

describe("the specifier of import()", () => {
  it.each([
    ["past a webpack magic comment", 'const m = import(/* webpackChunkName: "x" */ "./mod")'],
    ["past two comments", "const m = import(/* a */ /* b */ './mod')"],
    ["in a template with nothing substituted into it", "const m = import(`./mod`)"],
  ])("is read %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source)

    expect(imports).toEqual([{ source: "./mod", symbols: "*", line: 1, dynamic: true }])
    expect(errors).toEqual([])
  })

  it.each([
    ["a comment that is all there is", "const m = import(/* nothing here */)"],
    ["a variable", "const m = import(p)"],
    ["a concatenation", 'const m = import("" + x)'],
    ["a trailing substitution", `const m = import(\`./\${p}\`)`],
    ["a substitution in the middle", `const m = import(\`./a\${p}/b\`)`],
    ["a leading substitution", `const m = import(\`\${dir}/b\`)`],
    ["nothing but a substitution", `const m = import(\`\${p}\`)`],
  ])("gives no edge and no diagnostic for %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source)

    expect(imports).toEqual([])
    expect(errors).toEqual([])
  })
})

describe("a declaration that takes members of a module object the file imports", () => {
  const pg = { source: "pg", line: 2, dynamic: false }

  it.each<[string, string, string[]]>([
    [
      "a package's default import",
      'import pg from "pg"\nconst { Pool, Client: C } = pg',
      ["Pool", "Client as C"],
    ],
    ["a namespace import", 'import * as pg from "pg"\nconst Pool = pg.Pool', ["Pool"]],
    ["an import-equals-require", 'import pg = require("pg")\nconst P = pg["Pool"]', ["Pool as P"]],
    ["a `require()`", 'const pg = require("pg")\nvar { Pool } = pg', ["Pool"]],
    ["its default export", 'import * as pg from "pg"\nconst db = pg.default', ["default as db"]],
  ])("binds what a named import would, off %s", async (_label, source, symbols) => {
    const { imports } = await importsOf(source)

    expect(imports[1]).toEqual({ ...pg, symbols })
    expect(imports).toHaveLength(2)
  })

  it("republishes the names an exported one binds", async () => {
    const { imports } = await importsOf('import pg from "pg"\nexport const { Pool: P } = pg')

    expect(imports[1]).toEqual({
      ...pg,
      symbols: ["Pool as P"],
      reexports: [{ imported: "Pool", exported: "P" }],
    })
  })

  it.each([
    ["a workspace module's default export", 'import db from "./db"\nconst { Pool } = db'],
    ["a type-only import", 'import type * as pg from "pg"\nconst Pool = pg.Pool'],
    ["a named import", 'import { pg } from "pg"\nconst { Pool } = pg'],
    ["a member of a member", 'import pg from "pg"\nconst { Pool } = pg.native'],
    ["the object whole", 'import pg from "pg"\nconst db = pg'],
    ["a rest pattern alone", 'import pg from "pg"\nconst { ...rest } = pg'],
    ["a `let` assigned again", 'import pg from "pg"\nlet Pool = pg.Pool\nPool = traced(Pool)'],
    ["a function's own declaration", 'import pg from "pg"\nfunction f() { const { Pool } = pg }'],
  ])("binds nothing of %s", async (_label, source) => {
    const { imports } = await importsOf(source)

    expect(imports).toHaveLength(1)
  })
})

describe("an import() a top-level declaration awaits", () => {
  const m = { source: "./m", line: 1, dynamic: false }
  const bound = { ...m, loaded: true } as const

  it.each<[string, string, ImportEdge]>([
    [
      "the module object",
      'const m = await import("./m")',
      { ...bound, symbols: "*", namespaceBinding: "m" },
    ],
    [
      "a destructuring",
      'const { a, b: c } = await import("./m")',
      { ...bound, symbols: ["a", "b as c"] },
    ],
    ["a property read off it", 'const a = (await import("./m")).a', { ...bound, symbols: ["a"] }],
    [
      "its default export",
      'const { default: a } = await import("./m")',
      { ...bound, symbols: ["default as a"] },
    ],
  ])("binds what an import would: %s", async (_label, source, edge) => {
    const { imports } = await importsOf(source)

    expect(imports).toEqual([edge])
  })

  it.each([
    ["one not awaited", 'const m = import("./m")'],
    ["one in a function", 'async function f() { const { a } = await import("./m") }'],
    ["one whose result a call reads", 'const a = (await import("./m")).a()'],
    ["a statement of its own", 'await import("./m")'],
  ])("binds nothing anywhere else: %s", async (_label, source) => {
    const { imports } = await importsOf(source)

    expect(imports).toEqual([{ ...m, symbols: "*", dynamic: true }])
  })
})

describe("a CommonJS require()", () => {
  const m = { source: "./m", line: 1, dynamic: false }
  const bound = { ...m, loaded: true } as const

  it.each<[string, string, ImportEdge]>([
    [
      "a module object",
      'const m = require("./m")',
      { ...bound, symbols: "*", namespaceBinding: "m" },
    ],
    ["a `var`", "var m = require('./m')", { ...bound, symbols: "*", namespaceBinding: "m" }],
    ["a backtick", "let m = require(`./m`)", { ...bound, symbols: "*", namespaceBinding: "m" }],
    [
      "a comment",
      'const m = require(/* c */ "./m")',
      { ...bound, symbols: "*", namespaceBinding: "m" },
    ],
    [
      "a destructuring, renamed and defaulted entries included",
      'const { a, b: c, d = 1, e: f = 2, "g": h, "i-j": k } = require("./m")',
      { ...bound, symbols: ["a", "b as c", "d", "e as f", "g as h", "i-j as k"] },
    ],
    [
      "a property read off it",
      'const Router = require("./m").Router',
      { ...bound, symbols: ["Router"] },
    ],
    [
      "a property renamed",
      'const Client = require("./m")["Pool"]',
      { ...bound, symbols: ["Pool as Client"] },
    ],
    [
      "a property no identifier spells",
      'const check = require("./m")["is-ok"]',
      { ...bound, symbols: ["is-ok as check"] },
    ],
    [
      "its default export",
      'const app = require("./m").default',
      { ...bound, symbols: ["default as app"] },
    ],
    ["a rest pattern alone", 'const { ...rest } = require("./m")', { ...m, symbols: "*" }],
    ["an array pattern", 'const [first] = require("./m")', { ...m, symbols: "*" }],
    ["a destructured property", 'const { a } = require("./m").nested', { ...m, symbols: "*" }],
    ["a statement of its own", 'require("./m")', { ...m, symbols: "*" }],
    ["a call of what it gives back", 'const app = require("./m")()', { ...m, symbols: "*" }],
  ])("at the top level, binds what an import would: %s", async (_label, source, edge) => {
    const { imports, errors } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([edge])
    expect(errors).toEqual([])
  })

  it.each([
    ["in a function", "function load() {\n  const { PrismaClient } = require('@prisma/client')\n}"],
    ["in a callback", "jest.mock('./a', () =>\n  require('@prisma/client'))"],
    ["inside a `module.exports`", "module.exports = {\n  db: require('@prisma/client'),\n}"],
  ])("anywhere else, as an import that binds nothing: %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([{ source: "@prisma/client", symbols: "*", line: 2, dynamic: false }])
    expect(errors).toEqual([])
  })

  it("gives each declarator of a declaration its own edge, at the declaration's line", async () => {
    const { imports } = await importsOf(
      'const a = require("./a"),\n  { b } = require("./b"),\n  n = 1',
      "src/a.js",
    )

    expect(imports).toEqual([
      { ...bound, source: "./a", symbols: "*", namespaceBinding: "a" },
      { ...bound, source: "./b", symbols: ["b"] },
    ])
  })

  it.each<[string, string, ImportEdge]>([
    [
      "a rest pattern at the declaration's first line",
      'const {\n  ...rest\n} = require(\n  "./m",\n)',
      { ...m, symbols: "*" },
    ],
    [
      "an array pattern at the declaration's first line",
      'const [\n  first,\n] = require("./m")',
      { ...m, symbols: "*" },
    ],
    [
      "a destructured property at the declaration's first line",
      'const {\n  a,\n} = require("./m")\n  .nested',
      { ...m, symbols: "*" },
    ],
    [
      "a call of what it gives back at the call's line",
      'const app =\n  require("./m")()',
      { ...m, symbols: "*", line: 2 },
    ],
  ])("over several lines, puts the edge of %s", async (_label, source, edge) => {
    const { imports } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([edge])
  })

  it.each<[string, string, ImportEdge]>([
    [
      "a destructuring",
      'export const { a, b: c } = require("./m")',
      {
        ...bound,
        symbols: ["a", "b as c"],
        reexports: [
          { imported: "a", exported: "a" },
          { imported: "b", exported: "c" },
        ],
      },
    ],
    [
      "a module object",
      'export const m = require("./m")',
      {
        ...bound,
        symbols: "*",
        namespaceBinding: "m",
        reexports: [{ imported: "*", exported: "m" }],
      },
    ],
  ])(
    "reads an exported declaration as it reads one that is not, and republishes %s",
    async (_label, source, edge) => {
      const { imports } = await importsOf(source)

      expect(imports).toEqual([edge])
    },
  )

  it.each<[string, string, ImportEdge["reexports"]]>([
    [
      "names it takes from one",
      'const { a, b: c } = require("./m")\nmodule.exports = { a, d: c, limit: 5 }',
      [
        { imported: "a", exported: "a" },
        { imported: "b", exported: "d" },
      ],
    ],
    [
      "one itself",
      'const m = require("./m")\nmodule.exports = { m }',
      [{ imported: "*", exported: "m" }],
    ],
    [
      "a name an `import` binds",
      'import { a } from "./m"\nmodule.exports = { a }',
      [{ imported: "a", exported: "a" }],
    ],
    [
      "nothing of it, the object being replaced",
      'const { a } = require("./m")\nmodule.exports = { a }\nmodule.exports = {}',
      undefined,
    ],
  ])(
    "republishes what the object `module.exports` is given holds of a module — %s",
    async (_label, source, reexports) => {
      const { imports } = await importsOf(source, "src/a.js")

      expect(imports.map((edge) => edge.reexports)).toEqual([reexports])
    },
  )

  it.each([
    ["an empty key", 'const X = require("./m")[""]'],
    ["a blank key", 'const X = require("./m")[" "]'],
    ["a key that spells an alias", 'const X = require("./m")["a as b"]'],
    ["a key that spells the whole module", 'const X = require("./m")["*"]'],
    ["a key a variable holds", 'const X = require("./m")[name]'],
  ])("binds no name for a property an edge cannot spell: %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([{ ...m, symbols: "*" }])
    expect(errors).toEqual([])
  })

  it("leaves out a destructured key an edge cannot spell", async () => {
    const { imports } = await importsOf(
      'const { "": a, " ": b, "a as b": c, "*": e, [name]: d, ok } = require("./m")',
      "src/a.js",
    )

    expect(imports).toEqual([{ ...bound, symbols: ["ok"] }])
  })

  it.each([
    ["a function's parameter", 'function load(require) {\n  return require("./m")\n}'],
    [
      "a function's own declaration",
      'function load() {\n  const require = make()\n  return require("./m")\n}',
    ],
  ])("records nothing for a `require` %s binds", async (_label, source) => {
    const { imports } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([])
  })

  it("reads a `require` the module binds itself, as `createRequire` gives one", async () => {
    const { imports } = await importsOf(
      'import { createRequire } from "node:module"\nconst require = createRequire(import.meta.url)\nconst m = require("./m")',
      "src/a.mjs",
    )

    expect(imports).toEqual([
      { source: "node:module", symbols: ["createRequire"], line: 1, dynamic: false },
      { ...bound, symbols: "*", namespaceBinding: "m", line: 3 },
    ])
  })

  it("republishes what an export clause exports, as it would an import's", async () => {
    const { imports } = await importsOf('const { a } = require("./a")\nexport { a as b }')

    expect(imports).toEqual([
      {
        ...bound,
        source: "./a",
        symbols: ["a"],
        reexports: [{ imported: "a", exported: "b" }],
      },
    ])
  })

  it.each([
    ["a variable", "const m = require(name)"],
    ["a concatenation", 'const m = require("./" + name)'],
    ["a substitution", `const m = require(\`./\${name}\`)`],
    ["a second argument", 'const m = require("./m", "x")'],
    ["no argument", "const m = require()"],
    ["a member of something else", 'const m = module.require("./m")'],
    ["`require.resolve`", 'const p = require.resolve("./m")'],
  ])("gives no edge and no diagnostic for %s", async (_label, source) => {
    const { imports, errors } = await importsOf(source, "src/a.js")

    expect(imports).toEqual([])
    expect(errors).toEqual([])
  })
})
