import { importEdge, namespaceReexportEdge, reexportEdge } from "@aburi/test-support"
import type { ImportEdge, Symbol as IRSymbol, Reexport } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { resolveCallGraph } from "../src/callgraph"
import { makeLanguageId } from "../src/id"
import { edgesOf, type ImportClause, importsOf, withCalls } from "./fixtures/callgraph"
import { makeSymbol } from "./fixtures/ir"

const PYTHON_LAYOUTS = new Map([["py", { extensions: ["py"], directoryModule: "__init__" }]])

describe("import scope", () => {
  it.each<[string, string, ImportClause, string]>([
    [
      "a named import",
      "helper",
      { source: "./util", symbols: ["helper"] },
      "ts:src/util.ts#helper",
    ],
    [
      "an aliased import, by its exported name",
      "h",
      { source: "./util", symbols: ["helper as h"] },
      "ts:src/util.ts#helper",
    ],
    [
      "a namespace import, under the local binding rather than the module's basename",
      "helpers.helper",
      { source: "./my-utilities", symbols: "*", namespaceBinding: "helpers" },
      "ts:src/my-utilities.ts#helper",
    ],
  ])("resolves the callee bound by %s", (_binding, target, edge, to) => {
    const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 4 }])
    const result = resolveCallGraph({
      symbols: [caller, makeSymbol(to)],
      importsByFile: importsOf("src/a.ts", edge),
    })
    expect(result.edges.map((e) => [e.to, e.confidence])).toEqual([[to, "high"]])
  })

  describe("of a value assigned to a member", () => {
    const EXPORTED = ["assigned-member", "export-clause:run"]

    it.each<[string, string, readonly string[], string, string | null]>([
      ["its own file's `exports`", "ts:src/a.ts#exports.run", EXPORTED, "exports.run", "high"],
      ["another file's `exports`", "ts:src/b.ts#exports.run", EXPORTED, "exports.run", null],
      [
        "its own file's `exports`, where another target names the value",
        "ts:src/a.ts#res.run",
        EXPORTED,
        "exports.run",
        "high",
      ],
      [
        "its own file's member of any other receiver",
        "ts:src/a.ts#window.run",
        ["assigned-member"],
        "window.run",
        "high",
      ],
      [
        "another file's member deeper in its `exports`",
        "ts:src/b.ts#exports.a.run",
        ["assigned-member"],
        "exports.a.run",
        null,
      ],
      [
        "another file's member of any other receiver",
        "ts:src/b.ts#window.run",
        ["assigned-member"],
        "window.run",
        "medium",
      ],
    ])("reaches %s or not, by the path it spells", (_label, id, derivedBy, target, confidence) => {
      const result = resolveCallGraph({
        symbols: [
          withCalls("ts:src/a.ts#caller", [{ target, line: 4 }]),
          { ...makeSymbol(id), derivedBy: [...derivedBy] },
        ],
        importsByFile: new Map(),
      })

      expect(result.edges.map((e) => [e.to, e.confidence])).toEqual(
        confidence === null ? [] : [[id, confidence]],
      )
    })

    it("reaches neither of two values the file exports under one name", () => {
      const exporting = (name: string) => ({
        ...makeSymbol(`ts:src/a.ts#${name}`),
        derivedBy: EXPORTED,
      })
      const result = resolveCallGraph({
        symbols: [
          withCalls("ts:src/a.ts#caller", [{ target: "exports.run", line: 4 }]),
          exporting("first"),
          exporting("res.run"),
        ],
        importsByFile: new Map(),
      })

      expect(result.edges).toEqual([])
      expect(result.diagnostics.map(({ bucket }) => bucket)).toEqual(["ambiguous"])
    })

    it.each([
      ["whole", "m", "ts:src/m.ts#create"],
      ["by a member it exports beside its value", "m.run", "ts:src/m.ts#exports.run"],
      ["by a member of its value", "m.of", "ts:src/m.ts#create.of"],
    ])("reaches a module that exports its value and members, %s", (_label, target, to) => {
      const result = resolveCallGraph({
        symbols: [
          withCalls("ts:src/a.ts#caller", [{ target, line: 4 }]),
          {
            ...makeSymbol("ts:src/m.ts#create"),
            derivedBy: ["assigned-member", "export-assignment"],
          },
          { ...makeSymbol("ts:src/m.ts#create.of"), derivedBy: ["assigned-member"] },
          { ...makeSymbol("ts:src/m.ts#exports.run"), derivedBy: EXPORTED },
        ],
        importsByFile: importsOf("src/a.ts", {
          source: "./m",
          symbols: "*",
          namespaceBinding: "m",
        }),
      })

      expect(result.edges.map((e) => [e.to, e.confidence])).toEqual([[to, "high"]])
    })
  })

  it("reads a receiver's keyword as the module an import binds it to, and as no binding without one", () => {
    const caller = withCalls("ts:src/a/b.ts#caller", [{ target: "super.helper", line: 4 }])
    const callee = makeSymbol("ts:src/a.ts#helper")
    const bound = resolveCallGraph({
      symbols: [caller, callee],
      importsByFile: importsOf("src/a/b.ts", {
        source: "../a",
        symbols: "*",
        namespaceBinding: "super",
      }),
    })
    const unbound = resolveCallGraph({ symbols: [caller, callee], importsByFile: new Map() })

    expect(bound.edges.map((e) => e.to)).toEqual(["ts:src/a.ts#helper"])
    expect(unbound.edges).toEqual([])
  })

  it("ignores a dynamic import", () => {
    const caller = withCalls("ts:src/a.ts#caller", [{ target: "helper", line: 4 }])
    const callee = makeSymbol("ts:src/util.ts#helper")
    const result = resolveCallGraph({
      symbols: [caller, callee],
      importsByFile: importsOf("src/a.ts", {
        source: "./util",
        symbols: ["helper"],
        dynamic: true,
      }),
    })
    expect(result.edges).toEqual([])
  })

  it("answers each caller from its own directory and language when they share a specifier", () => {
    const py = { language: makeLanguageId("py") }
    const symbols = [
      withCalls("ts:src/a.ts#caller", [{ target: "helper", line: 4 }]),
      withCalls("ts:lib/a.ts#caller", [{ target: "helper", line: 4 }]),
      withCalls("py:src/a.py#caller", [{ target: "helper", line: 4 }], py),
      makeSymbol("ts:src/repo.ts#helper"),
      makeSymbol("ts:lib/repo.ts#helper"),
      makeSymbol("py:src/repo.py#helper", py),
    ]
    const importsByFile = new Map<string, readonly ImportEdge[]>(
      ["src/a.ts", "lib/a.ts", "src/a.py"].map((file) => [
        file,
        [importEdge({ source: "./repo", symbols: ["helper"] })],
      ]),
    )
    const result = resolveCallGraph({ symbols, importsByFile, moduleLayouts: PYTHON_LAYOUTS })
    expect(result.edges.map((edge) => [edge.from, edge.to])).toEqual([
      ["py:src/a.py#caller", "py:src/repo.py#helper"],
      ["ts:lib/a.ts#caller", "ts:lib/repo.ts#helper"],
      ["ts:src/a.ts#caller", "ts:src/repo.ts#helper"],
    ])
  })

  describe("a relative specifier reaches the file TypeScript would", () => {
    function resolveFrom(
      callerFile: string,
      specifier: string,
      calleeFiles: readonly string[],
      extensions?: readonly string[],
    ): string | null {
      const caller = withCalls(`ts:${callerFile}#caller`, [{ target: "helper", line: 4 }])
      const result = resolveCallGraph({
        symbols: [caller, ...calleeFiles.map((file) => makeSymbol(`ts:${file}#helper`))],
        importsByFile: importsOf(callerFile, { source: specifier, symbols: ["helper"] }),
        ...(extensions === undefined
          ? {}
          : { moduleLayouts: new Map([["ts", { extensions, directoryModule: "index" }]]) }),
      })
      return result.edges[0]?.to ?? null
    }

    it.each([
      ["./repo", "src/repo/index.ts"],
      ["./repo.js", "src/repo.ts"],
      ["./repo.js", "src/repo.tsx"],
      ["./repo.jsx", "src/repo.tsx"],
      ["./repo.mjs", "src/repo.mts"],
      ["./repo.cjs", "src/repo.cts"],
      ["./repo/index.js", "src/repo/index.ts"],
      ["../repo.js", "repo.ts"],
      ["./repo.js", "src/repo.js"],
      [".", "src/index.ts"],
      ["./", "src/index.ts"],
      ["..", "index.ts"],
      ["../", "index.ts"],
      ["./repo/..", "src/index.ts"],
      ["./repo.ts", "src/repo.ts"],
    ])("%s from src/a.ts resolves to %s", (specifier, file) => {
      expect(resolveFrom("src/a.ts", specifier, [file])).toBe(`ts:${file}#helper`)
    })

    it("`.` from a file at the workspace root reaches the root index", () => {
      expect(resolveFrom("a.ts", ".", ["index.ts"])).toBe("ts:index.ts#helper")
    })

    // Both files present, so each row holds one step of the order rather than only the set.
    it.each([
      ["./repo", ["src/repo.js", "src/repo.ts"], "src/repo.ts"],
      ["./repo", ["src/repo/index.ts", "src/repo.ts"], "src/repo.ts"],
      ["./repo.js", ["src/repo.js", "src/repo.ts"], "src/repo.ts"],
      ["./repo.js", ["src/repo.tsx", "src/repo.ts"], "src/repo.ts"],
      ["./repo.js", ["src/repo.jsx", "src/repo.js"], "src/repo.js"],
      ["./repo.js", ["src/repo.js", "src/repo.tsx"], "src/repo.tsx"],
      ["./repo.jsx", ["src/repo.ts", "src/repo.tsx"], "src/repo.tsx"],
      ["./repo.jsx", ["src/repo.jsx", "src/repo.ts"], "src/repo.ts"],
      ["./repo.jsx", ["src/repo.js", "src/repo.jsx"], "src/repo.jsx"],
      ["./repo.mjs", ["src/repo.mjs", "src/repo.mts"], "src/repo.mts"],
      ["./repo.cjs", ["src/repo.cjs", "src/repo.cts"], "src/repo.cts"],
    ])("%s with %j present resolves to %s", (specifier, files, expected) => {
      expect(resolveFrom("src/a.ts", specifier, files)).toBe(`ts:${expected}#helper`)
    })

    it("probes an extensionless specifier in the order its layout lists the extensions", () => {
      const files = ["src/repo.ts", "src/repo.js"]
      expect(resolveFrom("src/a.ts", "./repo", files, ["js", "ts"])).toBe("ts:src/repo.js#helper")
    })

    it("reaches `.ts` and `.js` from `./repo.jsx`, as TypeScript's `.jsx` arm does", () => {
      expect(resolveFrom("src/a.ts", "./repo.jsx", ["src/repo.ts"])).toBe("ts:src/repo.ts#helper")
      expect(resolveFrom("src/a.ts", "./repo.jsx", ["src/repo.js"])).toBe("ts:src/repo.js#helper")
    })

    it("falls back to a directory's index for a specifier with an extension, as TypeScript does outside ESM mode", () => {
      expect(resolveFrom("src/a.ts", "./repo.js", ["src/repo.js/index.ts"])).toBe(
        "ts:src/repo.js/index.ts#helper",
      )
    })

    it("does not read `./repo.mjs` as `repo.ts`: only the `.js` spelling maps to `.ts`", () => {
      expect(resolveFrom("src/a.ts", "./repo.mjs", ["src/repo.ts"])).toBeNull()
    })

    it.each(["./", ".", "./repo/.."])(
      "probes only the directory's index for %s, never the sibling file `<dir>.<ext>`",
      (specifier) => {
        expect(resolveFrom("src/a.ts", specifier, ["src.ts"])).toBeNull()
      },
    )

    it("takes a path written with a non-emitted extension as written, ahead of any other candidate", () => {
      const files = ["src/repo.tsx", "src/repo.ts.ts", "src/repo.ts"]
      expect(resolveFrom("src/a.ts", "./repo.ts", files)).toBe("ts:src/repo.ts#helper")
    })

    it("probes the file as written whatever the probe list holds, and filters only the other sources", () => {
      expect(resolveFrom("src/a.ts", "./repo.js", ["src/repo.js"], ["ts"])).toBe(
        "ts:src/repo.js#helper",
      )
      expect(resolveFrom("src/a.ts", "./repo.js", ["src/repo.tsx"], ["ts", "js"])).toBeNull()
    })
  })

  describe("an import resolves to the declaration an export clause exports under its name", () => {
    const stringType = makeSymbol("ts:src/x.ts#stringType", { derivedBy: ["export-clause:string"] })

    it.each<[string, string, ImportClause]>([
      ["a named import", "string", { source: "./x", symbols: ["string"] }],
      ["an aliased import", "str", { source: "./x", symbols: ["string as str"] }],
      ["a namespace import", "z.string", { source: "./x", symbols: "*", namespaceBinding: "z" }],
    ])("reaches it through %s", (_binding, target, edge) => {
      const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 4 }])
      const result = resolveCallGraph({
        symbols: [caller, stringType],
        importsByFile: importsOf("src/a.ts", edge),
      })
      expect(result.edges.map((e) => [e.to, e.confidence])).toEqual([
        ["ts:src/x.ts#stringType", "high"],
      ])
    })

    it("reaches it through a barrel that re-exports the name", () => {
      const caller = withCalls("ts:src/a.ts#caller", [{ target: "string", line: 4 }])
      const importsByFile = new Map<string, readonly ImportEdge[]>([
        ["src/a.ts", [importEdge({ source: "./barrel", symbols: ["string"] })]],
        ["src/barrel.ts", [reexportEdge("./x", "string")]],
      ])
      const result = resolveCallGraph({
        symbols: [caller, stringType],
        importsByFile,
        moduleFiles: new Map([["ts", new Set(importsByFile.keys())]]),
      })
      expect(result.edges.map((e) => [e.to, e.confidence])).toEqual([
        ["ts:src/x.ts#stringType", "high"],
      ])
    })

    it.each([
      ["kept", stringType, ["ts:src/x.ts#stringType"]],
      [
        "dropped, which leaves the call unresolved",
        makeSymbol("ts:src/x.ts#stringType", {
          derivedBy: ["export-clause:string"],
          dropped: true,
          dropReason: "empty body",
        }),
        [],
      ],
    ])(
      "takes it, %s, over a declaration of the clause's name, which the module does not export so",
      (_case, declared, edges) => {
        const caller = withCalls("ts:src/a.ts#caller", [{ target: "string", line: 4 }])
        const result = resolveCallGraph({
          symbols: [caller, declared, makeSymbol("ts:src/x.ts#string")],
          importsByFile: importsOf("src/a.ts", { source: "./x", symbols: ["string"] }),
        })
        expect(result.edges.map((e) => e.to)).toEqual(edges)
      },
    )
  })

  describe("a non-null assertion in a target binds what the name without it binds", () => {
    it.each<[string, string, IRSymbol[], ImportClause[], string, string]>([
      [
        "a function the file declares",
        "helper!",
        [makeSymbol("ts:src/a.ts#helper")],
        [],
        "ts:src/a.ts#helper",
        "high",
      ],
      [
        "a member of a binding the file declares",
        "api!.ping",
        [makeSymbol("ts:src/a.ts#api", { kind: "const" }), makeSymbol("ts:src/a.ts#api.ping")],
        [],
        "ts:src/a.ts#api.ping",
        "high",
      ],
      [
        "a named import",
        "helper!!",
        [makeSymbol("ts:src/util.ts#helper")],
        [{ source: "./util", symbols: ["helper"] }],
        "ts:src/util.ts#helper",
        "high",
      ],
      [
        "a namespace import",
        "helpers!.helper!",
        [makeSymbol("ts:src/util.ts#helper")],
        [{ source: "./util", symbols: "*", namespaceBinding: "helpers" }],
        "ts:src/util.ts#helper",
        "high",
      ],
      [
        "a member component scope finds",
        "Repo!.save",
        [makeSymbol("ts:src/z.ts#Repo.save", { kind: "method" })],
        [],
        "ts:src/z.ts#Repo.save",
        "medium",
      ],
    ])("reaches %s", (_what, target, callees, edges, to, confidence) => {
      const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 4 }])
      const result = resolveCallGraph({
        symbols: [caller, ...callees],
        importsByFile: importsOf("src/a.ts", ...edges),
      })
      expect(result.edges.map((e) => [e.to, e.confidence])).toEqual([[to, confidence]])
      expect(result.symbols[0]?.calls[0]?.target).toBe(target)
    })
  })

  describe("a type-only import binds a name to no value", () => {
    const helper = makeSymbol("ts:src/h.ts#helper")
    // An interface holds no member Symbols, so past it a value import would leave component and
    // workspace scope to find `Repo.save` by its spelling.
    const repo = makeSymbol("ts:src/repo.ts#Repo", { kind: "interface" })
    const namesake = makeSymbol("ts:src/z.ts#Repo.save", { kind: "method" })

    it.each<[string, string, ImportClause]>([
      [
        "a named import",
        "helper",
        { source: "./h", symbols: ["helper"], typeOnlyLocals: ["helper"] },
      ],
      [
        "a named import, past which another file declares the member by its spelling",
        "Repo.save",
        { source: "./repo", symbols: ["Repo"], typeOnlyLocals: ["Repo"] },
      ],
      [
        "an aliased import",
        "R.save",
        { source: "./repo", symbols: ["Repo as R"], typeOnlyLocals: ["R"] },
      ],
      [
        "a namespace import",
        "hs.helper",
        { source: "./h", symbols: "*", namespaceBinding: "hs", typeOnlyLocals: ["hs"] },
      ],
    ])("leaves a call through %s unresolved, bucketed `no-match`", (_binding, target, edge) => {
      const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 4 }])
      const result = resolveCallGraph({
        symbols: [caller, helper, repo, namesake],
        importsByFile: importsOf("src/a.ts", edge),
      })
      expect(result.edges).toEqual([])
      expect(result.diagnostics.map((d) => d.bucket)).toEqual(["no-match"])
    })

    it("leaves a value import beside it, of another name, to resolve", () => {
      const other = makeSymbol("ts:src/h.ts#other")
      const caller = withCalls("ts:src/a.ts#caller", [{ target: "other", line: 4 }])
      const result = resolveCallGraph({
        symbols: [caller, helper, other],
        importsByFile: importsOf("src/a.ts", {
          source: "./h",
          symbols: ["helper", "other"],
          typeOnlyLocals: ["helper"],
        }),
      })
      expect(result.edges.map((e) => e.to)).toEqual(["ts:src/h.ts#other"])
    })
  })

  describe("a default import resolves to the module's default export", () => {
    function resolvedOf(target: string, symbols: string[], callees: IRSymbol[]) {
      const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 6 }])
      const result = resolveCallGraph({
        symbols: [caller, ...callees],
        importsByFile: importsOf("src/a.ts", { source: "./x", symbols }),
      })
      return {
        edges: result.edges.map((edge) => [edge.to, edge.confidence]),
        unresolved: result.diagnostics.map((d) => [d.bucket, d.candidates]),
      }
    }

    it.each([
      [
        "an anonymous default export",
        makeSymbol("ts:src/x.ts#<default>", { derivedBy: ["export-default"] }),
      ],
      [
        "a `<default>` Symbol that carries no `export-default`, as a plugin reading only the declaration emits it",
        makeSymbol("ts:src/x.ts#<default>"),
      ],
    ])("reaches %s", (_what, anon) => {
      expect(resolvedOf("inc", ["default as inc"], [anon])).toEqual({
        edges: [["ts:src/x.ts#<default>", "high"]],
        unresolved: [],
      })
    })

    it("reaches a named default export imported under another name", () => {
      const makeApp = makeSymbol("ts:src/x.ts#makeApp", { derivedBy: ["export-default"] })
      expect(resolvedOf("createApp", ["default as createApp"], [makeApp])).toEqual({
        edges: [["ts:src/x.ts#makeApp", "high"]],
        unresolved: [],
      })
    })

    it("composes a dotted tail past the default export's own name, not the local one", () => {
      const svc = makeSymbol("ts:src/x.ts#Svc", { kind: "class", derivedBy: ["export-default"] })
      const run = makeSymbol("ts:src/x.ts#Svc::run", { kind: "method" })
      expect(resolvedOf("S.run", ["default as S"], [svc, run])).toEqual({
        edges: [["ts:src/x.ts#Svc::run", "high"]],
        unresolved: [],
      })
    })

    it("does not take a named export that happens to share the local name", () => {
      const createClient = makeSymbol("ts:src/x.ts#createClient", { derivedBy: ["export-default"] })
      const connect = makeSymbol("ts:src/x.ts#connect")
      const callees = [createClient, connect]
      expect(resolvedOf("connect", ["default as connect"], callees)).toEqual({
        edges: [["ts:src/x.ts#createClient", "high"]],
        unresolved: [],
      })
      expect(resolvedOf("connect", ["connect"], callees)).toEqual({
        edges: [["ts:src/x.ts#connect", "high"]],
        unresolved: [],
      })
    })

    it("leaves a module without a default export unresolved, bucketed `no-match`", () => {
      const connect = makeSymbol("ts:src/x.ts#connect")
      expect(resolvedOf("connect", ["default as connect"], [connect])).toEqual({
        edges: [],
        unresolved: [["no-match", []]],
      })
    })

    it("leaves two default exports unresolved, bucketed `ambiguous`, rather than taking one", () => {
      const a = makeSymbol("ts:src/x.ts#a", { derivedBy: ["export-default"] })
      const b = makeSymbol("ts:src/x.ts#b", { derivedBy: ["export-default"] })
      expect(resolvedOf("x", ["default as x"], [b, a])).toEqual({
        edges: [],
        unresolved: [["ambiguous", ["ts:src/x.ts#a", "ts:src/x.ts#b"]]],
      })
    })
  })

  describe("the value `export =` makes a module is what an import of the module binds", () => {
    const handler = makeSymbol("ts:src/x.ts#handler", { derivedBy: ["export-assignment"] })
    const svc = makeSymbol("ts:src/x.ts#Svc", { kind: "class", derivedBy: ["export-assignment"] })
    const of = makeSymbol("ts:src/x.ts#Svc::of", { kind: "method" })
    const whole = (source: string, reexports?: Reexport[]): ImportClause => ({
      source,
      symbols: "*",
      namespaceBinding: "m",
      ...(reexports === undefined ? {} : { reexports }),
    })
    const reassigned = (imported: string): Reexport[] => [{ imported, exported: "export=" }]

    function resolvedOf(
      target: string,
      edge: ImportClause,
      callees: readonly IRSymbol[],
      barrels: Readonly<Record<string, ImportClause>> = {},
    ) {
      const caller = withCalls("ts:src/a.ts#caller", [{ target, line: 4 }])
      const importsByFile = new Map([
        ...importsOf("src/a.ts", edge),
        ...Object.entries(barrels).flatMap(([file, barrel]) => [...importsOf(file, barrel)]),
      ])
      const result = resolveCallGraph({
        symbols: [caller, ...callees],
        importsByFile,
        moduleFiles: new Map([["ts", new Set(importsByFile.keys())]]),
      })
      return {
        edges: result.edges.map((e) => [e.to, e.confidence]),
        unresolved: result.diagnostics.map((d) => d.bucket),
      }
    }

    it.each<[string, string, ImportClause, IRSymbol[], Record<string, ImportClause>, string]>([
      ["the module bound whole, called", "m", whole("./x"), [handler], {}, "ts:src/x.ts#handler"],
      [
        "a member of the module bound whole",
        "m.of",
        whole("./x"),
        [svc, of],
        {},
        "ts:src/x.ts#Svc::of",
      ],
      [
        "a default import",
        "h",
        { source: "./x", symbols: ["default as h"] },
        [handler],
        {},
        "ts:src/x.ts#handler",
      ],
      [
        "a module whose `export =` names the module it binds whole",
        "m",
        whole("./b"),
        [handler],
        { "src/b.ts": { ...whole("./x", reassigned("*")), namespaceBinding: "h" } },
        "ts:src/x.ts#handler",
      ],
      [
        "a member of a module whose `export =` names the module it binds whole",
        "m.of",
        whole("./b"),
        [svc, of],
        { "src/b.ts": { ...whole("./x", reassigned("*")), namespaceBinding: "S" } },
        "ts:src/x.ts#Svc::of",
      ],
      [
        "a default import of a module whose `export =` names the module it binds whole",
        "h",
        { source: "./b", symbols: ["default as h"] },
        [handler],
        { "src/b.ts": { ...whole("./x", reassigned("*")), namespaceBinding: "h" } },
        "ts:src/x.ts#handler",
      ],
      [
        "a module whose `export =` names an export it imports",
        "m",
        whole("./b"),
        [makeSymbol("ts:src/x.ts#run", { derivedBy: ["export-keyword"] })],
        {
          "src/b.ts": {
            source: "./x",
            symbols: ["run as h"],
            reexports: reassigned("run"),
          },
        },
        "ts:src/x.ts#run",
      ],
    ])("reaches it through %s", (_binding, target, edge, callees, barrels, to) => {
      expect(resolvedOf(target, edge, callees, barrels)).toEqual({
        edges: [[to, "high"]],
        unresolved: [],
      })
    })

    const local = (name: string) => makeSymbol(`ts:src/x.ts#${name}`)

    it.each<[string, string, IRSymbol[], Record<string, ImportClause>]>([
      [
        "a member of a value a drop rule removed",
        "m.of",
        [
          makeSymbol("ts:src/x.ts#noop", { derivedBy: ["export-assignment"], dropped: true }),
          local("of"),
        ],
        {},
      ],
      [
        "a value a drop rule removed",
        "m",
        [makeSymbol("ts:src/x.ts#noop", { derivedBy: ["export-assignment"], dropped: true })],
        {},
      ],
      [
        "a member of a value no name holds",
        "m.find",
        [
          makeSymbol("ts:src/x.ts#<default>", { kind: "const", derivedBy: ["export-assignment"] }),
          local("find"),
        ],
        {},
      ],
      [
        "a member of a module it imports whole, against a declaration of the member's name",
        "m.run",
        [local("run"), makeSymbol("ts:src/impl.ts#handler", { derivedBy: ["export-assignment"] })],
        { "src/x.ts": { ...whole("./impl", reassigned("*")), namespaceBinding: "impl" } },
      ],
      [
        "a member of a module it imports whole that the scan did not read",
        "m.run",
        [local("run")],
        { "src/x.ts": { ...whole("./missing", reassigned("*")), namespaceBinding: "impl" } },
      ],
      [
        "a value two modules each make the other's",
        "m",
        [],
        {
          "src/x.ts": { ...whole("./y", reassigned("*")), namespaceBinding: "y" },
          "src/y.ts": { ...whole("./x", reassigned("*")), namespaceBinding: "x" },
        },
      ],
    ])("finds no declaration by name for %s", (_what, target, callees, barrels) => {
      expect(resolvedOf(target, whole("./x"), callees, barrels)).toEqual({
        edges: [],
        unresolved: ["no-match"],
      })
    })

    it("leaves a module with no export assignment, called whole, unresolved", () => {
      const anon = makeSymbol("ts:src/x.ts#<default>", { derivedBy: ["export-default"] })
      expect(resolvedOf("m", whole("./x"), [anon])).toEqual({
        edges: [],
        unresolved: ["no-match"],
      })
    })
  })
})

describe("a language's module layout", () => {
  const py = { language: makeLanguageId("py") }

  function resolveFromPython(specifier: string, calleeFiles: readonly string[]): string | null {
    const caller = withCalls("py:pkg/a.py#caller", [{ target: "helper", line: 4 }], py)
    const result = resolveCallGraph({
      symbols: [caller, ...calleeFiles.map((file) => makeSymbol(`py:${file}#helper`, py))],
      importsByFile: importsOf("pkg/a.py", { source: specifier, symbols: ["helper"] }),
      moduleLayouts: PYTHON_LAYOUTS,
    })
    return result.edges[0]?.to ?? null
  }

  it.each([
    [".", ["pkg/__init__.py"], "pkg/__init__.py"],
    ["./sub", ["pkg/sub.py"], "pkg/sub.py"],
    ["./sub", ["pkg/sub/__init__.py"], "pkg/sub/__init__.py"],
    ["..", ["__init__.py"], "__init__.py"],
    ["../models/user", ["models/user.py"], "models/user.py"],
  ])(
    "probes %s from pkg/a.py among %j with its own extensions and directory module",
    (specifier, files, expected) => {
      expect(resolveFromPython(specifier, files)).toBe(`py:${expected}#helper`)
    },
  )

  it("never probes another layout's directory module", () => {
    expect(resolveFromPython("./sub", ["pkg/sub/index.py"])).toBeNull()
  })
})

describe("a language whose packages are directories", () => {
  const go = { language: makeLanguageId("go") }
  const GO_LAYOUTS = new Map([["go", { extensions: ["go"], directoryPackage: true as const }]])
  const declared = (id: string, kind: IRSymbol["kind"] = "function") =>
    makeSymbol(id, { ...go, kind })

  function resolvedFrom(
    callerFile: string,
    target: string,
    callees: readonly IRSymbol[],
    ...edges: ImportClause[]
  ) {
    return resolvedApart({}, callerFile, target, callees, ...edges)
  }

  function resolvedApart(
    separatePackages: Readonly<Record<string, string>>,
    callerFile: string,
    target: string,
    callees: readonly IRSymbol[],
    ...edges: ImportClause[]
  ) {
    const caller = withCalls(`go:${callerFile}#caller`, [{ target, line: 4 }], go)
    const result = resolveCallGraph({
      symbols: [caller, ...callees],
      importsByFile: importsOf(callerFile, ...edges),
      moduleLayouts: GO_LAYOUTS,
      separatePackages: new Map(Object.entries(separatePackages)),
    })
    return {
      edges: result.edges.map((edge) => [edge.to, edge.confidence]),
      unresolved: result.diagnostics.map((d) => [d.bucket, d.candidates]),
    }
  }

  it.each<[string, string, IRSymbol[], string]>([
    ["a function", "helper", [declared("go:pkg/b.go#helper")], "go:pkg/b.go#helper"],
    [
      "a method declared apart from its type",
      "Repo.Save",
      [declared("go:pkg/b.go#Repo", "class"), declared("go:pkg/c.go#Repo.Save", "method")],
      "go:pkg/c.go#Repo.Save",
    ],
  ])(
    "reads %s another file of the package declares as the caller's own",
    (_what, target, callees, to) => {
      expect(resolvedFrom("pkg/a.go", target, callees)).toEqual({
        edges: [[to, "high"]],
        unresolved: [],
      })
    },
  )

  it("reaches what any file of an imported package declares through the import", () => {
    const callees = [declared("go:lib/store/a.go#Open"), declared("go:lib/store/b.go#Save")]
    const edge = { source: "../lib/store", symbols: "*" as const, namespaceBinding: "store" }
    expect(resolvedFrom("cmd/main.go", "store.Save", callees, edge)).toEqual({
      edges: [["go:lib/store/b.go#Save", "high"]],
      unresolved: [],
    })
  })

  it("leaves a name two files of the package declare, each for another build, ambiguous", () => {
    const callees = [declared("go:pkg/x_linux.go#open"), declared("go:pkg/x_windows.go#open")]
    expect(resolvedFrom("pkg/a.go", "open", callees)).toEqual({
      edges: [],
      unresolved: [["ambiguous", ["go:pkg/x_linux.go#open", "go:pkg/x_windows.go#open"]]],
    })
  })

  describe("a file that declares a package apart from its directory's", () => {
    const apart = { "pkg/db_test.go": "pkg_test" }
    const helpers = [declared("go:pkg/db.go#newDB"), declared("go:pkg/db_test.go#newDB")]

    it.each<[string, string, string]>([
      ["the directory's package", "pkg/a.go", "go:pkg/db.go#newDB"],
      ["the package apart", "pkg/db_test.go", "go:pkg/db_test.go#newDB"],
    ])("reads a name from a file of %s in that package alone", (_, callerFile, to) => {
      expect(resolvedApart(apart, callerFile, "newDB", helpers)).toEqual({
        edges: [[to, "high"]],
        unresolved: [],
      })
    })

    it("leaves a name only the directory's package declares unbound in the package apart", () => {
      const open = [declared("go:pkg/db.go#Open")]
      expect(resolvedApart(apart, "pkg/db_test.go", "Open", open)).toEqual({
        edges: [],
        unresolved: [["no-match", []]],
      })
    })

    it("imports the directory's package, though a file apart comes first", () => {
      const callees = [declared("go:pkg/a_test.go#Save"), declared("go:pkg/b.go#Save")]
      const edge = { source: "../pkg", symbols: "*" as const, namespaceBinding: "pkg" }
      expect(
        resolvedApart({ "pkg/a_test.go": "pkg_test" }, "cmd/main.go", "pkg.Save", callees, edge),
      ).toEqual({ edges: [["go:pkg/b.go#Save", "high"]], unresolved: [] })
    })
  })

  it("keeps two languages whose packages are directories apart in one directory", () => {
    const layouts = new Map([
      ...GO_LAYOUTS,
      ["golike", { extensions: ["gl"], directoryPackage: true as const }],
    ])
    const caller = withCalls("go:pkg/a.go#caller", [{ target: "helper", line: 4 }], go)
    const other = makeSymbol("golike:pkg/b.gl#helper", { language: makeLanguageId("golike") })
    const result = resolveCallGraph({
      symbols: [caller, other],
      importsByFile: new Map(),
      moduleLayouts: layouts,
    })
    expect(result.edges).toEqual([])
  })

  it.each(["pkg/inner/b.go", "other/b.go"])(
    "leaves a name only %s, in another package, declares unbound",
    (file) => {
      expect(resolvedFrom("pkg/a.go", "helper", [declared(`go:${file}#helper`)])).toEqual({
        edges: [],
        unresolved: [["no-match", []]],
      })
    },
  )
})

describe("a dotted namespace binding", () => {
  function resolvedTo(target: string, ...edges: ImportClause[]): string[] {
    const caller = withCalls("ts:src/main.ts#caller", [{ target, line: 4 }])
    const result = resolveCallGraph({
      symbols: [
        caller,
        makeSymbol("ts:src/a/index.ts#f"),
        makeSymbol("ts:src/a/b.ts#f"),
        makeSymbol("ts:src/a/b.ts#Repo"),
        makeSymbol("ts:src/a/b.ts#Repo.save"),
      ],
      importsByFile: importsOf("src/main.ts", ...edges),
    })
    return result.edges.map((edge) => edge.to)
  }

  const both: ImportClause[] = [
    { source: "./a", symbols: "*", namespaceBinding: "a" },
    { source: "./a/b", symbols: "*", namespaceBinding: "a.b" },
  ]

  it.each([
    ["a.b.f", "ts:src/a/b.ts#f"],
    ["a.b.Repo.save", "ts:src/a/b.ts#Repo.save"],
    ["a.f", "ts:src/a/index.ts#f"],
  ])("reads %s through the edge whose whole binding it starts with", (target, to) => {
    expect(resolvedTo(target, ...both)).toEqual([to])
  })

  it("reads nothing through a binding the target holds only the head of", () => {
    expect(resolvedTo("a.f", { source: "./a/b", symbols: "*", namespaceBinding: "a.b" })).toEqual(
      [],
    )
  })
})

describe("a name two edges re-export", () => {
  it.each<[string, string, string]>([
    ["the first names no file", "./missing", "./b"],
    ["the first's module does not declare it", "./other", "./b"],
  ])("is answered by the edge that reaches it where %s", (_case, named, whole) => {
    const caller = withCalls("ts:src/main.ts#caller", [{ target: "b.f", line: 4 }])
    const importsByFile = new Map<string, readonly ImportEdge[]>([
      ["src/main.ts", [importEdge({ source: "./pkg", symbols: ["b"] })]],
      ["src/pkg/index.ts", [reexportEdge(named, "b"), namespaceReexportEdge(whole, "b")]],
    ])
    const result = resolveCallGraph({
      symbols: [caller, makeSymbol("ts:src/pkg/b.ts#f"), makeSymbol("ts:src/pkg/other.ts#g")],
      importsByFile,
      moduleFiles: new Map([["ts", new Set(importsByFile.keys())]]),
    })
    expect(result.edges.map((edge) => edge.to)).toEqual(["ts:src/pkg/b.ts#f"])
  })
})

describe("a name two edges bind", () => {
  it("is the workspace's where one edge reaches it, though the other names a package", () => {
    const caller = withCalls("ts:src/main.ts#caller", [{ target: "b.f", line: 4 }])
    const callee = makeSymbol("ts:src/b.ts#f")
    const bound: ImportClause[] = [
      { source: "pkg", symbols: ["b"] },
      { source: "./b", symbols: "*", namespaceBinding: "b" },
    ]
    const result = resolveCallGraph({
      symbols: [caller, callee],
      importsByFile: importsOf("src/main.ts", ...bound),
    })
    expect(result.edges.map((edge) => edge.to)).toEqual(["ts:src/b.ts#f"])
  })
})

describe("an import the caller makes in its own scope", () => {
  const component = "app"
  const declared = [
    makeSymbol("ts:src/main.ts#load", { component }),
    makeSymbol("ts:src/main.ts#Codec", { component, kind: "class" }),
    makeSymbol("ts:src/main.ts#Codec.load", { component, kind: "method" }),
    makeSymbol("ts:src/main.ts#Gone", { component, kind: "class", dropped: true, dropReason: "x" }),
    makeSymbol("ts:src/local.ts#load", { component }),
    makeSymbol("ts:src/far.ts#Gone.load", { component, kind: "method" }),
    makeSymbol("ts:src/far.ts#Remote.load", { component, kind: "method" }),
  ]
  const ownCallTo = (target: string, clause: ImportClause, caller = "own") =>
    resolveCallGraph({
      symbols: [
        withCalls(`ts:src/main.ts#${caller}`, [{ target, line: 4 }], { component }),
        withCalls("ts:src/main.ts#other", [{ target: "load", line: 9 }], { component }),
        ...declared,
      ],
      importsByFile: importsOf("src/main.ts", { ...clause, bindsIn: caller }),
    })
  const fromOther = ["ts:src/main.ts#other", "ts:src/main.ts#load", "high"]

  it.each<[string, string, ImportClause, string, string]>([
    [
      "another module's declaration, not its own module's",
      "load",
      { source: "./local", symbols: ["load"] },
      "ts:src/local.ts#load",
      "high",
    ],
    [
      "a namesake elsewhere, where neither module declares the name",
      "Remote.load",
      { source: "./local", symbols: ["Remote"] },
      "ts:src/far.ts#Remote.load",
      "medium",
    ],
  ])("leads a call to %s", (_label, target, clause, reached, confidence) => {
    const result = ownCallTo(target, clause)
    expect(edgesOf(result)).toEqual([fromOther, ["ts:src/main.ts#own", reached, confidence]])
    expect(result.diagnostics).toEqual([])
  })

  it.each<[string, string, ImportClause, string, string?]>([
    ["for a package's export", "load", { source: "json", symbols: ["load"] }, "external"],
    [
      "for a package's export the caller is named after",
      "dumps",
      { source: "json", symbols: ["dumps"] },
      "external",
      "dumps",
    ],
    [
      "for a name its module holds no declaration of",
      "Codec.load",
      { source: "./local", symbols: ["Codec"] },
      "no-match",
    ],
    [
      "though a drop rule removed the declaration, for such a name",
      "Gone.load",
      { source: "./local", symbols: ["Gone"] },
      "no-match",
    ],
  ])("hides the module's declaration %s", (_label, target, clause, bucket, caller) => {
    const result = ownCallTo(target, clause, caller)
    expect(edgesOf(result)).toEqual([fromOther])
    expect(result.diagnostics.map((diagnostic) => diagnostic.bucket)).toEqual([bucket])
  })
})
