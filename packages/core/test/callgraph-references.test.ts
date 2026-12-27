import { symbolId } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { type Reference, referenceKey, resolveCallGraph } from "../src/callgraph"
import { heritagesOf, importsOf, params } from "./fixtures/callgraph"
import { makeSymbol } from "./fixtures/ir"

const MODULE = symbolId("ts:src/app.ts#<module>")

function referenced(
  names: readonly Reference[],
  overrides: {
    imports?: Parameters<typeof importsOf>[1]
    caller?: Parameters<typeof makeSymbol>[1]
  } = {},
) {
  const result = resolveCallGraph({
    symbols: [
      makeSymbol(MODULE, overrides.caller ?? {}),
      makeSymbol("ts:src/app.ts#app"),
      makeSymbol("ts:src/users.ts#router"),
      makeSymbol("ts:src/gone.ts#router", { dropped: true, dropReason: "test" }),
    ],
    importsByFile:
      overrides.imports === undefined ? new Map() : importsOf("src/app.ts", overrides.imports),
    references: new Map([[MODULE, names]]),
  })
  return Object.fromEntries(result.references.get(MODULE) ?? [])
}

describe("resolveCallGraph — references", () => {
  it("binds a name its own file declares at module level", () => {
    expect(referenced(["app"])).toEqual({ app: "ts:src/app.ts#app" })
  })

  it("binds a name an import brings in, as the call graph binds a call's head", () => {
    expect(
      referenced(["users"], { imports: { source: "./users", symbols: ["router as users"] } }),
    ).toEqual({ users: "ts:src/users.ts#router" })
  })

  it("binds a name the module declares though another function imports one of that name", () => {
    const imports = { source: "./users", symbols: ["router as app"], bindsIn: "other" }
    expect(referenced(["app"], { imports })).toEqual({ app: "ts:src/app.ts#app" })
  })

  it.each([
    ["a name nothing binds", ["missing"], {}],
    ["a parameter of the referring Symbol", ["app"], { caller: { signature: params("app") } }],
    [
      "a name an import binds to a dropped Symbol",
      ["gone"],
      { imports: { source: "./gone", symbols: ["router as gone"] } },
    ],
  ])("binds nothing to %s", (_, names, overrides) => {
    expect(referenced(names, overrides)).toEqual({})
  })

  it.each<[string, string, Parameters<typeof makeSymbol>[1], string | undefined]>([
    ["the member of a value an import brings in", "users.list", {}, "ts:src/users.ts#Users.list"],
    ["nothing to a member its type lacks", "users.missing", {}, undefined],
    ["nothing to a parameter's member", "users.list", { signature: params("users") }, undefined],
  ])("binds %s", (_, name, caller, to) => {
    const { references } = resolveCallGraph({
      symbols: [
        makeSymbol(MODULE, caller),
        makeSymbol("ts:src/users.ts#users", { kind: "const", derivedBy: ["export-keyword"] }),
        makeSymbol("ts:src/users.ts#Users", { kind: "class" }),
        makeSymbol("ts:src/users.ts#Users.list", { kind: "method" }),
      ],
      importsByFile: importsOf("src/app.ts", { source: "./users", symbols: ["users"] }),
      valueTypes: new Map([[symbolId("ts:src/users.ts#users"), "Users"]]),
      references: new Map([[MODULE, [name]]]),
    })
    expect(references.get(MODULE)?.get(name)).toBe(to)
  })

  it.each([
    ["the value the module exports whole", "./users", "", "ts:src/users.ts#router"],
    ["a name read off it", "./users", "helper", "ts:src/users.ts#helper"],
    ["a name of a module that exports no value whole", "./gone", "helper", "ts:src/gone.ts#helper"],
    ["nothing to a name the module lacks", "./users", "missing", undefined],
    ["nothing to a dropped Symbol", "./gone", "router", undefined],
    ["nothing to a module the scan did not read", "express", "", undefined],
    ["nothing to a module that exports no value whole", "./gone", "", undefined],
  ])("binds a module loaded in place to %s", (_, module, name, to) => {
    const reference = { module, name }
    const result = resolveCallGraph({
      symbols: [
        makeSymbol(MODULE),
        makeSymbol("ts:src/users.ts#router", {
          derivedBy: ["assigned-member", "export-assignment"],
        }),
        makeSymbol("ts:src/users.ts#helper", {
          derivedBy: ["assigned-member", "export-clause:helper"],
        }),
        makeSymbol("ts:src/gone.ts#router", { dropped: true, dropReason: "test" }),
        makeSymbol("ts:src/gone.ts#helper"),
      ],
      importsByFile: new Map(),
      references: new Map([[MODULE, [reference]]]),
    })
    expect(result.references.get(MODULE)?.get(referenceKey(reference))).toBe(to)
  })
})

describe("resolveCallGraph — a member of a value the Symbol holds", () => {
  const MAKE = "ts:src/box.ts#make"
  const RUN = "ts:src/box.ts#Box.run"

  function reached(reference: Exclude<Reference, string>, makes = "Box") {
    const { references } = resolveCallGraph({
      symbols: [
        makeSymbol(MODULE, { calls: [{ target: "make", line: 2, resolved: null }] }),
        makeSymbol("ts:src/app.ts#box"),
        makeSymbol("ts:src/app.ts#box.run"),
        makeSymbol(MAKE, { kind: "function" }),
        makeSymbol("ts:src/box.ts#Box", { kind: "class", derivedBy: ["export-keyword"] }),
        makeSymbol(RUN, { kind: "method" }),
      ],
      importsByFile: importsOf("src/app.ts", { source: "./box", symbols: ["make", "Box"] }),
      returnSources: new Map([[symbolId(MAKE), { type: makes }]]),
      references: new Map([[MODULE, [reference]]]),
    })
    return references.get(MODULE)?.get(referenceKey(reference))
  }

  it.each<[string, Exclude<Reference, string>]>([
    ["the type it is declared with", { name: "box.run", receiverType: "Box" }],
    ["what the call it is the result of gives", receivedFrom("make", 2)],
    ["its type, where the source says both", { ...receivedFrom("make", 9), receiverType: "Box" }],
  ])("is reached through %s", (_, reference) => {
    expect(reached(reference)).toBe(RUN)
  })

  it.each<[string, Exclude<Reference, string>, string?]>([
    ["a type without the member", { name: "box.stop", receiverType: "Box" }],
    ["a type nothing binds", { name: "box.run", receiverType: "Crate" }],
    ["a call the Symbol does not make", receivedFrom("make", 3)],
    ["a call that gives a type nothing binds", receivedFrom("make", 2), "Crate"],
  ])("is bound to nothing, nor to a namesake of the file's, through %s", (_, reference, makes) => {
    expect(reached(reference, makes)).toBeUndefined()
  })

  it("is told apart from a member spelled alike of another value", () => {
    const references = [
      "box.run",
      { name: "box.run", receiverType: "Box" },
      { name: "box.run", receiverType: "Crate" },
      receivedFrom("make", 2),
      receivedFrom("make", 3),
      { name: "box.run", module: "./box" },
    ]
    expect(new Set(references.map(referenceKey)).size).toBe(references.length)
  })

  function receivedFrom(target: string, line: number) {
    return { name: "box.run", receiverCall: { target, line } }
  }
})

describe("resolveCallGraph — the classes whose instances have a method", () => {
  const BASE = "ts:src/base.ts#Base"
  const LIST = "ts:src/base.ts#Base.list"
  const MIDDLE = "ts:src/middle.ts#Middle"
  const CATS = "ts:src/cats.ts#Cats"
  const extending = (file: string, source: string, name: string) =>
    importsOf(file, { source, symbols: [name] })

  function holding(options: {
    heritages: Parameters<typeof heritagesOf>[0]
    asked?: string[]
    tests?: string
    dropped?: string
  }) {
    const { heritages, asked = [CATS], tests, dropped } = options
    const { classesHolding } = resolveCallGraph({
      symbols: [BASE, MIDDLE, CATS]
        .map((id) =>
          makeSymbol(id, {
            kind: "class",
            ...(id === dropped ? { dropped: true, dropReason: "test" } : {}),
          }),
        )
        .concat(makeSymbol(LIST, { kind: "method" })),
      importsByFile: new Map([
        ...extending("src/cats.ts", "./middle", "Middle"),
        ...extending("src/middle.ts", "./base", "Base"),
      ]),
      classHeritages: heritagesOf(heritages),
      isTestFile: (file) => file === tests,
      classMembers: { classes: asked.map(symbolId), methods: [symbolId(LIST)] },
    })
    return classesHolding.get(symbolId(LIST)) ?? []
  }

  const chain: Parameters<typeof heritagesOf>[0] = [
    [CATS, "Middle"],
    [MIDDLE, "Base"],
  ]

  it.each<[string, Parameters<typeof holding>[0], string[]]>([
    ["the class that declares it", { heritages: [], asked: [BASE] }, [BASE]],
    ["one that inherits it through another module's class", { heritages: chain }, [CATS]],
    ["each of those asked for", { heritages: chain, asked: [BASE, CATS] }, [BASE, CATS]],
    ["one that inherits it through a dropped class", { heritages: chain, dropped: MIDDLE }, [CATS]],
    ["no class that extends another", { heritages: [] }, []],
    [
      "none that declares the member itself",
      {
        heritages: [
          [CATS, "Middle", ["list"]],
          [MIDDLE, "Base"],
        ],
      },
      [],
    ],
    [
      "none below one that declares it",
      {
        heritages: [
          [CATS, "Middle"],
          [MIDDLE, "Base", ["list"]],
        ],
      },
      [],
    ],
    ["no test's class", { heritages: chain, tests: "src/cats.ts" }, []],
  ])("are %s", (_, options, classes) => {
    expect(holding(options)).toEqual(classes)
  })
})
