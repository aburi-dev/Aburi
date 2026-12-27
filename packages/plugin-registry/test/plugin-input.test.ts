import { errorFrom, importEdge, makeCall } from "@aburi/test-support"
import {
  type CallCandidate,
  type EffectsManifest,
  type ImportEdge,
  type PackageReference,
  PLUGIN_SCHEMA_URL,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  assertImportBinding,
  assertNamespaceBinding,
  assertNonEmptySegments,
  capSpelling,
  databaseDerivedBy,
  declaredByTypeorm,
  defineEffectsManifest,
  endsWithSegments,
  exportedNamesOf,
  fileImportGate,
  hasLiteralFirstArgument,
  hasMatchingImport,
  headMayBeImported,
  type ImportGate,
  identifierMentions,
  identifierWords,
  importBindingOf,
  importBindingsOf,
  importedReceiverOf,
  importGate,
  matchesModuleOrSubpath,
  moduleSegments,
  type NonEmptySegments,
  namedForTypeorm,
  nameImportGate,
  namesInstanceOf,
  namesPrismaClient,
  type OtherApi,
  otherApiOfReceiver,
  otherApiOfType,
  PluginInputError,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  receiverConfidence,
  receiverHeldByRef,
  receiverIsField,
  receiverTypeFromMatchingModule,
  spelledArgument,
  spelledMember,
  typedReceiverConfidence,
  typeormReceiverNamed,
  typeormRoleNamed,
} from "../src/plugin-input"

const ORIGIN: PluginInputOrigin = { plugin: "effects-example", filePath: "src/service.ts" }

function edge(source: string, line: number): ImportEdge {
  return importEdge({ source, symbols: ["Thing"], line })
}

describe("assertNonEmptySegments", () => {
  it.each([
    ["prisma.user.create", ["prisma", "user", "create"], "create"],
    ["fetch", ["fetch"], "fetch"],
  ])("splits %s into its segments and its last one", (target, segments, last) => {
    expect(assertNonEmptySegments(target, ORIGIN)).toEqual({ segments, last })
  })

  it("types the first segment as present, so callers index it without a cast", () => {
    const first: string = assertNonEmptySegments("db.select", ORIGIN).segments[0]
    expect(first).toBe("db")
  })

  it("throws for an empty target, naming the plugin and the file", () => {
    expect(() => assertNonEmptySegments("", ORIGIN)).toThrow(
      "effects-example (src/service.ts): CallCandidate.target is empty — language plugin emitted an unnormalized callee",
    )
  })

  it.each([
    ["leading dot", ".create"],
    ["trailing dot", "prisma.user."],
    ["adjacent dots", "prisma..create"],
    ["a lone dot", "."],
  ])("throws for a target with %s", (_label, target) => {
    expect(() => assertNonEmptySegments(target, ORIGIN)).toThrow(
      `effects-example (src/service.ts): CallCandidate.target "${target}" has empty segment(s) — language plugin emitted an unnormalized callee`,
    )
  })

  it("reports the caller's own plugin name and file, not a hardcoded one", () => {
    const other: PluginInputOrigin = { plugin: "effects-other", filePath: "app/routes/x.tsx" }
    expect(() => assertNonEmptySegments("", other)).toThrow(
      /^effects-other \(app\/routes\/x\.tsx\)/,
    )
    expect(() => assertNonEmptySegments("a..b", other)).toThrow(
      /^effects-other \(app\/routes\/x\.tsx\)/,
    )
  })
})

describe("hasMatchingImport", () => {
  const isExample = (source: string) => source === "example-orm"

  it.each([
    ["some edge", [edge("react", 1), edge("example-orm", 2)], true],
    ["no edge", [edge("react", 1), edge("zod", 2)], false],
    ["an empty import list", [], false],
  ])("answers whether the predicate holds for %s", (_, imports, expected) => {
    expect(hasMatchingImport(imports, ORIGIN, isExample)).toBe(expected)
  })

  it("throws for an empty ImportEdge.source, naming the plugin, file, and line", () => {
    expect(() => hasMatchingImport([edge("", 7)], ORIGIN, isExample)).toThrow(
      "effects-example (src/service.ts, line 7): ImportEdge.source is empty — language plugin emitted an unnormalized import edge",
    )
  })

  it("validates every edge before matching, so a broken edge after a match still throws", () => {
    expect(() =>
      hasMatchingImport([edge("example-orm", 1), edge("", 2)], ORIGIN, isExample),
    ).toThrow(/line 2/)
  })

  it("reports the first broken edge when several are malformed", () => {
    expect(() => hasMatchingImport([edge("", 3), edge("", 9)], ORIGIN, isExample)).toThrow(/line 3/)
  })

  it("hands the predicate the module specifier only", () => {
    const seen: string[] = []
    hasMatchingImport([edge("react", 1), edge("example-orm", 2)], ORIGIN, (source) => {
      seen.push(source)
      return false
    })
    expect(seen).toEqual(["react", "example-orm"])
  })
})

describe("importBindingOf", () => {
  it.each<[string, ImportEdge[], string, object | null]>([
    ["a named import", [importEdge({ source: "./db", symbols: ["db"] })], "db", { imported: "db" }],
    [
      "an aliased import, by its local",
      [importEdge({ source: "./db", symbols: ["client as db"] })],
      "db",
      { imported: "client" },
    ],
    [
      "a namespace import",
      [importEdge({ source: "./db", symbols: "*", namespaceBinding: "db" })],
      "db",
      { imported: "*" },
    ],
    ["no import of the name", [importEdge({ source: "./db", symbols: ["other"] })], "db", null],
    [
      "a dynamic import, which binds nothing",
      [importEdge({ source: "./db", symbols: ["db"], dynamic: true })],
      "db",
      null,
    ],
  ])("finds %s", (_case, imports, local, expected) => {
    const bound = importBindingOf(imports, local, ORIGIN)
    expect(bound === null ? null : { imported: bound.imported }).toEqual(expected)
  })

  it("takes the last edge that binds the name", () => {
    const last = importEdge({ source: "./second", symbols: ["db"], line: 2 })
    const imports = [importEdge({ source: "./first", symbols: ["db"] }), last]
    expect(importBindingOf(imports, "db", ORIGIN)?.edge).toBe(last)
  })

  it("takes a statement's named edge over its submodule reading of the name", () => {
    const named = importEdge({ source: "sqlalchemy.orm", symbols: ["Session"], line: 1 })
    const submodule = importEdge({
      source: "sqlalchemy.orm.Session",
      symbols: "*",
      namespaceBinding: "Session",
      line: 1,
    })
    expect(importBindingOf([named, submodule], "Session", ORIGIN)?.edge).toBe(named)
  })

  it("takes a later statement's binding of the name over both readings of an earlier one", () => {
    const later = importEdge({ source: "./db", symbols: ["Session"], line: 2 })
    const imports = [
      importEdge({ source: "sqlalchemy.orm", symbols: ["Session"], line: 1 }),
      importEdge({
        source: "sqlalchemy.orm.Session",
        symbols: "*",
        namespaceBinding: "Session",
        line: 1,
      }),
      later,
    ]
    expect(importBindingOf(imports, "Session", ORIGIN)?.edge).toBe(later)
  })
})

describe("importBindingsOf", () => {
  it.each<[string, ImportEdge, object[]]>([
    [
      "each name a named import binds, beside the name its module exports",
      importEdge({ source: "./db", symbols: ["db", "client as pool", "default as Db"] }),
      [
        { imported: "db", local: "db" },
        { imported: "client", local: "pool" },
        { imported: "default", local: "Db" },
      ],
    ],
    [
      "nothing for a namespace import",
      importEdge({ source: "./db", symbols: "*", namespaceBinding: "db" }),
      [],
    ],
    [
      "nothing for a dynamic import, whatever names it is written with",
      importEdge({ source: "./db", symbols: ["db"], dynamic: true }),
      [],
    ],
  ])("reads %s", (_case, edge, expected) => {
    expect(importBindingsOf(edge, ORIGIN)).toEqual(expected)
  })
})

describe("importGate", () => {
  const isOrm = (source: string) => source === "example-orm"
  const upstream = (entries: Record<string, string[]>) => new Map(Object.entries(entries))

  const db = (dbUpstream: string[]) =>
    importEdge({ source: "./db", symbols: ["db"], upstream: upstream({ db: dbUpstream }) })
  const typeImport = importEdge({ source: "example-orm", symbols: ["Model"] })

  it.each<[string, ImportEdge[], string, ImportGate]>([
    ["the file's own import", [importEdge({ source: "example-orm" })], "db", "direct"],
    [
      "a binding whose re-exports end at the library",
      [importEdge({ source: "./db", symbols: ["db"], origins: new Map([["db", "example-orm"]]) })],
      "db",
      "direct",
    ],
    ["the module declaring the call's leading name", [db(["example-orm"])], "db", "bound"],
    [
      "the module declaring the call's leading name, beside a type the file imports from the library",
      [typeImport, db(["example-orm"])],
      "db",
      "bound",
    ],
    [
      "the file's own import, where no import the scan followed binds the leading name",
      [typeImport, importEdge({ source: "./db", symbols: ["db"] })],
      "db",
      "direct",
    ],
    [
      "a module the file imports another name from",
      [
        importEdge({
          source: "./prisma.service",
          symbols: ["PrismaService"],
          upstream: upstream({ PrismaService: ["example-orm"] }),
        }),
      ],
      "this",
      "reached",
    ],
    [
      "nothing that leads to the library",
      [importEdge({ source: "./env", symbols: ["env"], upstream: upstream({ env: [] }) })],
      "this",
      null,
    ],
  ])("places the client through %s", (_case, imports, head, expected) => {
    expect(importGate(imports, head, ORIGIN, isOrm)).toBe(expected)
  })

  it.each<[string, ImportEdge]>([
    ["a workspace module that imports no matching one", db(["./env"])],
    [
      "a workspace module that imports no matching one, beside another name that leads to one",
      importEdge({
        source: "./db",
        symbols: ["db", "schema"],
        upstream: upstream({ db: ["./env"], schema: ["example-orm"] }),
      }),
    ],
    [
      "re-exports that end at another package",
      importEdge({
        source: "./db",
        symbols: ["db"],
        origins: new Map([["db", "other-orm"]]),
        upstream: upstream({ db: ["example-orm", "other-orm"] }),
      }),
    ],
  ])(
    "places nothing for a leading name bound to %s, whatever else the file imports",
    (_case, binding) => {
      expect(importGate([typeImport, binding], "db", ORIGIN, isOrm)).toBeNull()
    },
  )

  it("validates every edge, a match before a broken one included", () => {
    expect(() =>
      importGate([importEdge({ source: "example-orm" }), edge("", 2)], "db", ORIGIN, isOrm),
    ).toThrow(/line 2/)
  })
})

describe("fileImportGate", () => {
  const isOrm = (source: string) => source === "example-orm"
  const elsewhere = importEdge({
    source: "./db",
    symbols: ["db"],
    upstream: new Map([["db", ["./env"]]]),
  })
  const reaching = importEdge({
    source: "./store",
    symbols: ["store"],
    upstream: new Map([["store", ["example-orm"]]]),
  })

  it.each<[string, ImportEdge[], ImportGate]>([
    [
      "the file's own import, beside a binding of the name to another module",
      [elsewhere, importEdge({ source: "example-orm" })],
      "direct",
    ],
    ["a module the file imports another name from", [elsewhere, reaching], "reached"],
    ["nothing that leads to the library", [elsewhere], null],
  ])("answers by %s, whatever an import binds", (_case, imports, expected) => {
    expect(fileImportGate(imports, ORIGIN, isOrm)).toBe(expected)
    expect(importGate(imports, "db", ORIGIN, isOrm)).toBeNull()
  })

  it.each<[string, string, ReturnType<typeof nameImportGate>]>([
    ["leads to the library", "store", "bound"],
    ["leads elsewhere", "db", null],
    ["does not exist, though the file imports the library", "this", "unfollowed"],
  ])("is not asked where the import that binds the name alone %s", (_case, name, expected) => {
    const imports = [elsewhere, reaching, importEdge({ source: "example-orm" })]
    expect(nameImportGate(imports, name, ORIGIN, isOrm)).toBe(expected)
  })

  it("validates every edge", () => {
    expect(() =>
      fileImportGate([importEdge({ source: "example-orm" }), edge("", 2)], ORIGIN, isOrm),
    ).toThrow(/line 2/)
  })
})

describe("receiverTypeFromMatchingModule", () => {
  const isOrm = (source: string) => source === "example-orm"

  it.each<[string, ImportEdge[], string | undefined, boolean]>([
    [
      "a type the library's module binds",
      [importEdge({ source: "example-orm", symbols: ["Client"] })],
      "Client",
      true,
    ],
    [
      "a type read through a namespace import",
      [importEdge({ source: "example-orm", symbols: "*", namespaceBinding: "orm" })],
      "orm.Client",
      true,
    ],
    [
      "a type a workspace module re-exports from the library",
      [
        importEdge({
          source: "./db",
          symbols: ["Client"],
          origins: new Map([["Client", "example-orm"]]),
        }),
      ],
      "Client",
      true,
    ],
    [
      "a type the workspace declares",
      [importEdge({ source: "./db", symbols: ["Db"] })],
      "Db",
      false,
    ],
    ["a type no import binds", [], "Client", false],
    [
      "a call that carries no type",
      [importEdge({ source: "example-orm", symbols: ["Client"] })],
      undefined,
      false,
    ],
  ])("answers for %s", (_case, imports, receiverType, expected) => {
    expect(receiverTypeFromMatchingModule(imports, receiverType, ORIGIN, isOrm)).toBe(expected)
  })
})

describe("packagePathOf", () => {
  it.each<[string, ImportEdge[], string, object | null]>([
    [
      "a default import, its export first",
      [importEdge({ source: "axios", symbols: ["default as http"] })],
      "http.create",
      { source: "axios", path: ["default", "create"] },
    ],
    [
      "a namespace import, from the member read off it",
      [importEdge({ source: "axios", symbols: "*", namespaceBinding: "ax" })],
      "ax.create",
      { source: "axios", path: ["create"] },
    ],
    [
      "a workspace module's re-export, at the package it ends at",
      [importEdge({ source: "./http", symbols: ["Client"], origins: new Map([["Client", "ky"]]) })],
      "Client",
      { source: "ky", path: ["Client"] },
    ],
    [
      "a re-export that renames, under the name the package exports",
      [
        importEdge({
          source: "./http",
          symbols: ["http"],
          origins: new Map([["http", "axios"]]),
          originNames: new Map([["http", "default"]]),
        }),
      ],
      "http.create",
      { source: "axios", path: ["default", "create"] },
    ],
    [
      "a re-export of the package whole, from the member read off it",
      [
        importEdge({
          source: "./http",
          symbols: ["ax"],
          origins: new Map([["ax", "axios"]]),
          originNames: new Map([["ax", "*"]]),
        }),
      ],
      "ax.create",
      { source: "axios", path: ["create"] },
    ],
    ["a name no import binds", [], "http.create", null],
    [
      "a name a statement also reads as a submodule, through its named edge",
      [
        importEdge({ source: "sqlalchemy.orm", symbols: ["Session"], line: 1 }),
        importEdge({
          source: "sqlalchemy.orm.Session",
          symbols: "*",
          namespaceBinding: "Session",
          line: 1,
        }),
      ],
      "Session.query",
      { source: "sqlalchemy.orm", path: ["Session", "query"] },
    ],
    [
      "a dotted binding, from the module the path spells whole",
      [
        importEdge({ source: "sqlalchemy", symbols: "*", namespaceBinding: "sqlalchemy" }),
        importEdge({ source: "sqlalchemy.orm", symbols: "*", namespaceBinding: "sqlalchemy.orm" }),
      ],
      "sqlalchemy.orm.Session",
      { source: "sqlalchemy.orm", path: ["Session"] },
    ],
    [
      "a dotted binding's leading module, where the path spells no more of it",
      [
        importEdge({ source: "sqlalchemy", symbols: "*", namespaceBinding: "sqlalchemy" }),
        importEdge({ source: "sqlalchemy.orm", symbols: "*", namespaceBinding: "sqlalchemy.orm" }),
      ],
      "sqlalchemy.create_engine",
      { source: "sqlalchemy", path: ["create_engine"] },
    ],
    [
      "no dotted binding where a later import binds the leading name to another value",
      [
        importEdge({ source: "sqlalchemy.orm", symbols: "*", namespaceBinding: "sqlalchemy.orm" }),
        importEdge({ source: "./compat", symbols: ["sqlalchemy"], line: 2 }),
      ],
      "sqlalchemy.orm.Session",
      { source: "./compat", path: ["sqlalchemy", "orm", "Session"] },
    ],
  ])("reads %s", (_case, imports, written, expected) => {
    expect(packagePathOf(imports, written, ORIGIN)).toEqual(expected)
  })

  it.each([
    [
      "a default import",
      { written: "http.create", source: "axios", imported: "default" },
      ["default", "create"],
    ],
    ["a namespace import", { written: "ax.create", source: "axios", imported: "*" }, ["create"]],
  ])(
    "reads another module's name through %s as it reads the file's own",
    (_case, reference, path) => {
      expect(packagePathOfReference(reference)).toEqual({ source: "axios", path })
    },
  )
})

describe("exportedNamesOf", () => {
  it.each<[string, readonly string[], readonly string[]]>([
    ["a named import's export", ["Queue"], ["Queue"]],
    ["an export read off CommonJS's module object", ["default", "Queue"], ["Queue"]],
    ["the module object itself", ["default"], []],
    ["a member read off an export", ["Queue", "prototype"], ["Queue", "prototype"]],
  ])("reads %s", (_case, path, names) => {
    expect(exportedNamesOf(path)).toEqual(names)
  })
})

describe("headMayBeImported", () => {
  it.each<[string, Parameters<typeof headMayBeImported>[0], boolean]>([
    ["a name the module or an import declares", {}, true],
    ["a name a scope inside the module declares", { localHead: true }, false],
    ["a name nothing declares", { unboundHead: true }, false],
  ])("reads %s", (_case, call, expected) => {
    expect(headMayBeImported(call)).toBe(expected)
  })
})

describe("importedReceiverOf", () => {
  const value = { call: { written: "axios.create", source: "axios", imported: "default" } }
  const values = new Map([["api", value]])

  it.each<[string, ImportEdge, readonly [string, ...string[]], object | null]>([
    [
      "the name a named import takes",
      importEdge({ source: "./api", symbols: ["api as client"], values }),
      ["client", "get"],
      { value, members: ["get"] },
    ],
    [
      "the member read off a namespace import",
      importEdge({ source: "./api", symbols: "*", namespaceBinding: "lib", values }),
      ["lib", "api", "defaults", "get"],
      { value, members: ["defaults", "get"] },
    ],
    [
      "nothing for a namespace import's own call",
      importEdge({ source: "./api", symbols: "*", namespaceBinding: "lib", values }),
      ["lib"],
      null,
    ],
    [
      "nothing for a name the scan handed no value for",
      importEdge({ source: "./api", symbols: ["cache"], values }),
      ["cache", "get"],
      null,
    ],
    [
      "the member read off a dotted binding the path spells whole",
      importEdge({ source: "app.api", symbols: "*", namespaceBinding: "app.api", values }),
      ["app", "api", "api", "get"],
      { value, members: ["get"] },
    ],
  ])("reads %s", (_case, edge, segments, expected) => {
    const head = importEdge({ source: "app", symbols: "*", namespaceBinding: "app" })
    expect(importedReceiverOf([head, edge], segments, ORIGIN)).toEqual(expected)
  })
})

describe("spelledArgument", () => {
  it.each([
    ["a literal", makeCall({ target: "f", literalArgs: ["/a"] }), "/a"],
    [
      "a template, each substitution a *",
      makeCall({ target: "f", literalArgs: [null], templateArgs: [["/a/", "/b"]] }),
      "/a/*/b",
    ],
    [
      "a run of substitutions with no text between them as one *",
      makeCall({ target: "f", literalArgs: [null], templateArgs: [["", "", "?ids=", ""]] }),
      "*?ids=*",
    ],
    [
      "a template spread over lines, its whitespace one space",
      makeCall({ target: "f", literalArgs: [null], templateArgs: [["/a/\r\n    ", "/b"]] }),
      "/a/ */b",
    ],
    [
      "a long template, cut once its pieces are joined",
      makeCall({
        target: "f",
        literalArgs: [null],
        templateArgs: [["a".repeat(118), "b".repeat(10)]],
      }),
      `${"a".repeat(118)}*b...`,
    ],
    ["nothing for another argument", makeCall({ target: "f", literalArgs: [null] }), null],
  ])("reads %s", (_case, call, expected) => {
    expect(spelledArgument(call, 0)).toBe(expected)
  })

  it("reads a long argument whole when asked, its whitespace still collapsed", () => {
    const call = makeCall({
      target: "f",
      literalArgs: [null],
      templateArgs: [[`${"a".repeat(118)}\n  `, "b".repeat(10)]],
    })
    expect(spelledArgument(call, 0, { whole: true })).toBe(`${"a".repeat(118)} *${"b".repeat(10)}`)
  })
})

describe("capSpelling", () => {
  const astral = "😀"
  const ascii = (length: number): string => "a".repeat(length)

  it.each([
    ["exactly 120 code points whole", ascii(120), ascii(120)],
    ["121 code points cut after 120", ascii(121), `${ascii(120)}...`],
    [
      "an astral character straddling the cut whole",
      `${ascii(119)}${astral}${astral}`,
      `${ascii(119)}${astral}...`,
    ],
    ["120 astral characters whole", astral.repeat(120), astral.repeat(120)],
    [
      "more than 120 astral characters cut after 120",
      `${astral.repeat(120)}tail`,
      `${astral.repeat(120)}...`,
    ],
  ])("keeps %s", (_case, text, expected) => {
    expect(capSpelling(text)).toBe(expected)
  })
})

describe("spelledMember", () => {
  it.each([
    ["a literal", makeCall({ target: "f", objectArgs: [{ url: "/a" }] }), "url", "/a"],
    [
      "a template, each run of substitutions a *",
      makeCall({
        target: "f",
        objectArgs: [{ url: null }],
        objectTemplateArgs: [{ url: ["/a/", "", "/b"] }],
      }),
      "url",
      "/a/*/b",
    ],
    [
      "nothing for another value",
      makeCall({ target: "f", objectArgs: [{ url: null }] }),
      "url",
      null,
    ],
    [
      "nothing for a member the object lacks",
      makeCall({ target: "f", objectArgs: [{}] }),
      "url",
      null,
    ],
    [
      "nothing for a name only the prototype holds",
      makeCall({ target: "f", objectArgs: [{}], objectTemplateArgs: [{}] }),
      "toString",
      null,
    ],
    ["nothing for an argument that is no object literal", makeCall({ target: "f" }), "url", null],
  ])("reads %s", (_case, call, name, expected) => {
    expect(spelledMember(call, 0, name)).toBe(expected)
  })

  it("reads a long member whole when asked", () => {
    const call = makeCall({ target: "f", objectArgs: [{ url: `/${"a".repeat(200)}` }] })
    expect(spelledMember(call, 0, "url", { whole: true })).toBe(`/${"a".repeat(200)}`)
    expect(spelledMember(call, 0, "url")).toBe(`/${"a".repeat(119)}...`)
  })
})

describe("assertImportBinding", () => {
  const named = (symbols: string[], line = 1): ImportEdge =>
    importEdge({ source: "example-orm", symbols, line })

  it.each([
    ["an unaliased entry", { imported: "Thing", local: "Thing" }, "Thing"],
    ["an aliased entry", { imported: "Thing", local: "T" }, "Thing as T"],
  ])("accepts %s", (_, binding, raw) => {
    expect(() => assertImportBinding(binding, raw, named([raw]), ORIGIN)).not.toThrow()
  })

  it.each([
    ["exported half", { imported: "", local: "T" }, " as T"],
    ["local half", { imported: "Thing", local: "" }, "Thing as "],
    ["entry as a whole", { imported: "", local: "" }, ""],
  ])("rejects an entry whose %s is empty, naming the plugin, file and line", (_, binding, raw) => {
    expect(() => assertImportBinding(binding, raw, named([raw], 4), ORIGIN)).toThrow(
      `effects-example (src/service.ts, line 4): ImportEdge.symbols entry "${raw}" has an empty half — language plugin emitted an unnormalized import edge`,
    )
  })
})

describe("assertNamespaceBinding", () => {
  const namespaceEdge = importEdge({ source: "example-orm", symbols: "*", line: 3 })

  it("accepts a binding that names something", () => {
    expect(() => assertNamespaceBinding("orm", namespaceEdge, ORIGIN)).not.toThrow()
  })

  it("rejects an empty binding, naming the plugin, file and line", () => {
    expect(() => assertNamespaceBinding("", namespaceEdge, ORIGIN)).toThrow(
      "effects-example (src/service.ts, line 3): ImportEdge.namespaceBinding is empty — language plugin emitted an unnormalized import edge",
    )
  })
})

describe("PluginInputError", () => {
  it.each([
    ["an empty callee", () => assertNonEmptySegments("", ORIGIN), "unnormalized-callee"],
    [
      "a callee with an empty first segment",
      () => assertNonEmptySegments(".create", ORIGIN),
      "unnormalized-callee",
    ],
    [
      "a callee with an empty later segment",
      () => assertNonEmptySegments("prisma..create", ORIGIN),
      "unnormalized-callee",
    ],
    [
      "an empty import source",
      () => hasMatchingImport([edge("", 1)], ORIGIN, () => true),
      "unnormalized-import-source",
    ],
    [
      "an import entry with an empty half",
      () => assertImportBinding({ imported: "", local: "T" }, " as T", edge("orm", 1), ORIGIN),
      "unnormalized-import-binding",
    ],
    [
      "an empty namespace binding",
      () => assertNamespaceBinding("", edge("orm", 1), ORIGIN),
      "unnormalized-namespace-binding",
    ],
  ])("codes %s, naming the plugin and the file", async (_label, attempt, code) => {
    expect(await errorFrom(PluginInputError, attempt)).toMatchObject({
      name: "PluginInputError",
      code,
      plugin: ORIGIN.plugin,
      filePath: ORIGIN.filePath,
    })
  })
})

describe("namesInstanceOf", () => {
  it.each([
    ["knex", true],
    ["readKnex", true],
    ["knexClient", true],
    ["knex_read_replica", true],
    ["db", false],
    ["knexLogger", false],
    ["knexClientErrors", false],
    ["knexed", false],
  ])("reads `%s` as %s", (name, expected) => {
    expect(namesInstanceOf("knex", name)).toBe(expected)
  })
})

describe("identifierWords", () => {
  it("splits a camelCase identifier into lowercase words", () => {
    expect(identifierWords("prismaClient")).toEqual(["prisma", "client"])
    expect(identifierWords("readReplicaDb")).toEqual(["read", "replica", "db"])
  })

  it("splits on separators — underscores, dollars, dashes", () => {
    expect(identifierWords("_prisma")).toEqual(["prisma"])
    expect(identifierWords("read_replica_db")).toEqual(["read", "replica", "db"])
    expect(identifierWords("$db")).toEqual(["db"])
    expect(identifierWords("read-replica")).toEqual(["read", "replica"])
  })

  it("keeps an acronym run whole", () => {
    expect(identifierWords("DBClient")).toEqual(["db", "client"])
    expect(identifierWords("HTTPClient")).toEqual(["http", "client"])
    expect(identifierWords("DB")).toEqual(["db"])
  })

  it("treats digits as boundaries rather than words", () => {
    expect(identifierWords("db2")).toEqual(["db"])
    expect(identifierWords("v2Client")).toEqual(["v", "client"])
  })

  it("returns an empty list for a name with no letters", () => {
    expect(identifierWords("")).toEqual([])
    expect(identifierWords("__")).toEqual([])
    expect(identifierWords("42")).toEqual([])
  })

  it("is a word split, not a substring search — the distinction the callers rely on", () => {
    expect(identifierWords("feedback")).toEqual(["feedback"])
    expect(identifierWords("context")).toEqual(["context"])
  })
})

describe("receiverIsField", () => {
  it.each<[string, NonEmptySegments, Pick<CallCandidate, "dynamicReceiver">, boolean]>([
    ["a field", ["this", "redis", "get"], {}, true],
    ["a call written in place", ["this", "open", "get"], { dynamicReceiver: true }, false],
    ["a member of a field", ["this", "app", "redis", "get"], {}, false],
    ["a name", ["redis", "get"], {}, false],
  ])("is asked of %s", (_label, segments, call, isField) => {
    expect(receiverIsField(segments, call)).toBe(isField)
  })
})

describe("receiverHeldByRef", () => {
  const madeBy = (target: string) => ({ receiverRootCall: { target, line: 1 } })

  it.each<[string, NonEmptySegments, Parameters<typeof receiverHeldByRef>[1], boolean]>([
    ["a name that ends as a ref's does", ["seenRef", "current", "delete"], {}, true],
    ["a ref asserted to hold a value", ["seenRef", "current!", "delete"], {}, true],
    ["a ref a member holds", ["props", "seenRef", "current", "delete"], {}, true],
    ["a name useRef gives a value", ["seen", "current", "delete"], madeBy("useRef"), true],
    ["one a namespace's does", ["seen", "current", "delete"], madeBy("React.useRef"), true],
    ["a field createRef gives one", ["this", "x", "current", "f"], madeBy("createRef"), true],
    ["a member of a ref's value", ["dbRef", "current", "user", "delete"], {}, false],
    ["another call's value", ["prisma", "current", "delete"], madeBy("makeClient"), false],
    ["a name that only holds the letters", ["href", "current", "delete"], {}, false],
    ["another member of a ref", ["seenRef", "users", "delete"], {}, false],
    ["a bare current", ["current", "delete"], {}, false],
  ])("of %s", (_label, segments, call, held) => {
    expect(receiverHeldByRef(segments, call)).toBe(held)
  })
})

describe("moduleSegments and endsWithSegments", () => {
  it.each([
    ["../src/db/client.ts", "db/client", true],
    ["@/db/client/index.js", "./db/client", true],
    ["@company/db", "@company/db", true],
    ["../my-db/client", "db/client", false],
    ["./client", "db/client", false],
    ["./client", "./", false],
  ])("match %s against %s", (specifier, tail, matches) => {
    expect(endsWithSegments(moduleSegments(specifier), moduleSegments(tail))).toBe(matches)
  })
})

describe("identifierMentions", () => {
  const vocabulary: ReadonlySet<string> = new Set(["db", "prisma", "tx"])

  it("is true when any word of the name is in the vocabulary", () => {
    expect(identifierMentions("db", vocabulary)).toBe(true)
    expect(identifierMentions("prismaClient", vocabulary)).toBe(true)
    expect(identifierMentions("readReplicaDb", vocabulary)).toBe(true)
    expect(identifierMentions("_tx", vocabulary)).toBe(true)
  })

  it("is false when no word is in the vocabulary", () => {
    expect(identifierMentions("router", vocabulary)).toBe(false)
    expect(identifierMentions("cache", vocabulary)).toBe(false)
    expect(identifierMentions("feedback", vocabulary)).toBe(false)
    expect(identifierMentions("context", vocabulary)).toBe(false)
    expect(identifierMentions("", vocabulary)).toBe(false)
  })
})

describe("hasLiteralFirstArgument", () => {
  it("is true when the first argument was a literal", () => {
    expect(hasLiteralFirstArgument({ literalArgs: ["/users/:id", null] })).toBe(true)
    expect(hasLiteralFirstArgument({ literalArgs: ["42"] })).toBe(true)
  })

  it("is false when the first argument was not a literal", () => {
    expect(hasLiteralFirstArgument({ literalArgs: [null, "second"] })).toBe(false)
  })

  it("is false for a call with no arguments", () => {
    // Nothing to be a literal. Arity is a separate question, decided by the caller.
    expect(hasLiteralFirstArgument({ literalArgs: [] })).toBe(false)
  })
})

describe("matchesModuleOrSubpath", () => {
  const isDrizzle = matchesModuleOrSubpath("drizzle-orm")

  it.each(["drizzle-orm", "drizzle-orm/postgres-js", "drizzle-orm/aws-data-api/pg"])(
    "accepts the root or any subpath: %s",
    (source) => {
      expect(isDrizzle(source)).toBe(true)
    },
  )

  it.each(["drizzle", "drizzle-orm-mock", "not-drizzle-orm", "@drizzle/kit"])(
    "rejects the lookalike %s — the `/` is the boundary",
    (source) => {
      expect(isDrizzle(source)).toBe(false)
    },
  )

  it("accepts any of several roots", () => {
    const isTrpcClient = matchesModuleOrSubpath("@trpc/client", "@trpc/next")
    expect(isTrpcClient("@trpc/next/app-dir/client")).toBe(true)
    expect(isTrpcClient("@trpc/server")).toBe(false)
  })
})

describe("receiverConfidence", () => {
  const namesDb = (segment: string) => segment === "db"
  const oneArg = { argumentCount: 1 }
  const twoArgs = { argumentCount: 2 }
  const dynamic = { argumentCount: 1, dynamicReceiver: true }

  it("is high only when the receiver is named, static, and within arity", () => {
    expect(receiverConfidence("db", oneArg, 1, namesDb)).toBe("high")
  })

  it.each([
    ["an unrecognized receiver", "store", oneArg, 1],
    ["a missing receiver", undefined, oneArg, 1],
    ["a dynamic receiver", "db", dynamic, 1],
    ["an over-long argument list", "db", twoArgs, 1],
  ])("is medium for %s", (_label, segment, call, max) => {
    expect(receiverConfidence(segment, call, max, namesDb)).toBe("medium")
  })

  it("reads the arity limit off the terminal the caller passes", () => {
    expect(receiverConfidence("db", twoArgs, 2, namesDb)).toBe("high")
  })
})

describe("typedReceiverConfidence", () => {
  it.each([
    ["a static receiver within arity", { argumentCount: 1 }, "high"],
    ["a dynamic receiver", { argumentCount: 1, dynamicReceiver: true }, "medium"],
    ["an over-long argument list", { argumentCount: 2 }, "medium"],
  ])("is the tier of %s", (_case, call, expected) => {
    expect(typedReceiverConfidence(call, 1)).toBe(expected)
  })
})

describe("defineEffectsManifest", () => {
  it("builds the shared effects-plugin manifest around the two chosen literals and the version", () => {
    const manifest = defineEffectsManifest("effects-foo", "effects-plugin:foo", "1.2.3")
    expect(manifest).toEqual({
      $schema: PLUGIN_SCHEMA_URL,
      name: "effects-foo",
      version: "1.2.3",
      type: "effects",
      engines: { aburi: "*" },
      provides: {
        effects: [],
        effectPrefixes: [],
        extKinds: [],
        extKindPrefixes: [],
        derivedByPrefixes: ["effects-plugin:foo"],
        frameworks: [],
      },
    })
    // Narrow literals survive, and the result is an `EffectsManifest` — both compile-time.
    const name: "effects-foo" = manifest.name
    const prefixes: ["effects-plugin:foo"] = manifest.provides.derivedByPrefixes
    const widened: EffectsManifest = manifest
    expect([name, prefixes, widened.type]).toEqual([
      "effects-foo",
      ["effects-plugin:foo"],
      "effects",
    ])
  })

  it("keeps xPrefix and capabilities off the shape, so reading either is a compile error", () => {
    const manifest = defineEffectsManifest("effects-foo", "effects-plugin:foo", "1.2.3")
    // @ts-expect-error `xPrefix` is the registry's to derive, not the manifest's to declare.
    const xPrefix = manifest.xPrefix
    // @ts-expect-error a first-party effects plugin claims no capabilities.
    const capabilities = manifest.capabilities
    expect([xPrefix, capabilities]).toEqual([undefined, undefined])
  })
})

describe("namesPrismaClient", () => {
  it.each([
    ["prisma", true],
    ["prismaService", true],
    ["readReplicaDb", true],
    ["tx", true],
    ["feedback", false],
    ["client", false],
  ])("reads %s as %s", (segment, expected) => {
    expect(namesPrismaClient(segment)).toBe(expected)
  })
})

describe("typeormRoleNamed", () => {
  it.each([
    ["usersRepository", "repository"],
    ["repo", "repository"],
    ["manager", "manager"],
    ["entityManager", "manager"],
    ["mongoManager", "manager"],
    ["em", "manager"],
    ["dataSource", "dataSource"],
    ["AppDataSource", "dataSource"],
    ["queryRunner", "queryRunner"],
    ["queryBuilder", "query"],
    ["qb", "query"],
    ["cacheManager", null],
    ["dbManager", null],
    ["repoCache", null],
    ["tx", null],
  ])("reads %s as %s", (segment, expected) => {
    expect(typeormRoleNamed(segment)).toBe(expected)
  })
})

describe("typeormReceiverNamed", () => {
  it.each<[string, readonly [string, ...string[]], string | null]>([
    ["the receiver's name", ["this", "usersRepository", "find"], "repository"],
    ["nothing for a model behind a Prisma client", ["prisma", "manager", "update"], null],
    ["nothing behind a client a Prisma word names", ["this", "db", "manager", "delete"], null],
    ["nothing for a call of a bare name", ["find"], null],
  ])("reads %s", (_case, segments, expected) => {
    expect(typeormReceiverNamed(segments)).toBe(expected)
  })
})

describe("namedForTypeorm", () => {
  const usersRepository = ["this", "usersRepository", "find"] as const

  it.each<[string, ImportEdge, boolean]>([
    ["a file that imports typeorm", importEdge({ source: "typeorm", symbols: ["In"] }), true],
    [
      "a file that imports only @nestjs/typeorm",
      importEdge({ source: "@nestjs/typeorm", symbols: ["InjectRepository"] }),
      true,
    ],
    [
      "nothing in a file that reaches no TypeORM",
      importEdge({ source: "@prisma/client", symbols: ["PrismaClient"] }),
      false,
    ],
  ])("places by name in %s", (_case, edge, expected) => {
    expect(namedForTypeorm([edge], usersRepository, ORIGIN)).toBe(expected)
  })
})

describe("declaredByTypeorm", () => {
  const imports = [importEdge({ source: "typeorm", symbols: ["Repository"] })]

  it.each<[string, object, boolean]>([
    ["a TypeORM class", { receiverType: "Repository" }, true],
    [
      "a workspace class that inherits the member from a TypeORM class",
      {
        receiverType: "UsersRepository",
        inheritedFrom: { written: "Repository", source: "typeorm", imported: "Repository" },
      },
      true,
    ],
    [
      "nothing for one that inherits it from another package's class",
      {
        receiverType: "UsersRepository",
        inheritedFrom: { written: "Base", source: "@acme/orm", imported: "Base" },
      },
      false,
    ],
    ["nothing for another type", { receiverType: "Map" }, false],
  ])("reads a receiver declared with %s", (_case, overrides, expected) => {
    const call = makeCall({ target: "this.users.update", ...overrides })
    expect(declaredByTypeorm(imports, call, ORIGIN)).toBe(expected)
  })
})

describe("otherApiOfType", () => {
  const library = { matches: (source: string) => source === "example-orm", word: "orm" }
  const imports = [
    importEdge({ source: "example-orm", symbols: ["Client"], external: new Set(["Client"]) }),
    importEdge({
      source: "stripe",
      symbols: ["default as Stripe"],
      external: new Set(["default"]),
    }),
    importEdge({
      source: "mysql2",
      symbols: "*",
      namespaceBinding: "mysql",
      external: new Set(["*"]),
    }),
    importEdge({
      source: "nestjs-orm",
      symbols: ["OrmService"],
      external: new Set(["OrmService"]),
    }),
    importEdge({ source: "@acme/db", symbols: ["Db"] }),
    importEdge({ source: "./types", symbols: ["Cache"], upstream: new Map([["Cache", []]]) }),
    importEdge({
      source: "./clients",
      symbols: ["Redis", "Store", "Aliased"],
      upstream: new Map([
        ["Redis", ["ioredis"]],
        ["Store", ["example-orm"]],
        ["Aliased", ["$lib/db"]],
      ]),
      origins: new Map([
        ["Redis", "ioredis"],
        ["Store", "example-orm"],
        ["Aliased", "$lib/db"],
      ]),
      external: new Set(["Redis", "Store"]),
    }),
  ]
  const file = { imports, declared: new Set(["Storage"]) }

  it.each<[string, string | undefined, OtherApi | null]>([
    ["a class of the platform's", "Map", "platform"],
    ["a package's default export", "Stripe", "package"],
    ["a member of a package bound whole", "mysql.Connection", "package"],
    ["a package's type a workspace module passes on", "Redis", "package"],
    ["the library's type", "Client", null],
    ["the library's type a workspace module passes on", "Store", null],
    ["a package's type named for the library", "OrmService", null],
    ["a type of a module the scan could not follow", "Db", null],
    ["such a type a workspace module passes on", "Aliased", null],
    ["an imported workspace type named like the platform's", "Cache", null],
    ["a type of the file's own named like the platform's", "Storage", null],
    ["a name nothing binds", "Db2", null],
    ["no type", undefined, null],
  ])("answers for %s", (_case, type, expected) => {
    expect(otherApiOfType(file, type, ORIGIN, library)).toBe(expected)
  })

  it.each<[string, PackageReference, OtherApi | null]>([
    [
      "another package's class",
      { written: "Base", source: "@vendor/base", imported: "Base", external: true },
      "package",
    ],
    [
      "a class the scan cannot say a package exports",
      { written: "Base", source: "$lib/base", imported: "Base" },
      null,
    ],
    [
      "the library's",
      { written: "Client", source: "example-orm", imported: "Client", external: true },
      null,
    ],
    [
      "a package's class named for the library",
      { written: "OrmService", source: "nestjs-orm", imported: "OrmService", external: true },
      null,
    ],
  ])(
    "reads a workspace class by the class it inherits from: %s",
    (_case, inheritedFrom, expected) => {
      const call = makeCall({ target: "this.x.run", receiverType: "X", inheritedFrom })
      expect(otherApiOfReceiver(file, call, ORIGIN, library)).toBe(expected)
    },
  )
})

describe("databaseDerivedBy", () => {
  it("names each database effect under the plugin's prefix", () => {
    expect(databaseDerivedBy("effects-plugin:orm")).toEqual({
      "db.read": "effects-plugin:orm:read",
      "db.write": "effects-plugin:orm:write",
      "db.transaction": "effects-plugin:orm:tx",
      "db.migration": "effects-plugin:orm:migration",
    })
  })
})
