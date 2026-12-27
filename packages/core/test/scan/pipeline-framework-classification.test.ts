import { componentId, makeCall, noopRegistry, relativePath } from "@aburi/test-support"
import type {
  ClassifyContext,
  Confidence,
  FileComponent,
  FilePackage,
  FrameworkPlugin,
  ImportEdge,
  SymbolCandidate,
  VocabRegistry,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeCallSiteKey, makeSymbolCallKey } from "../../src/call-site"
import {
  extractOneSymbol,
  stubCandidate,
  stubEffectsPlugin,
  stubFrameworkPlugin,
  stubLanguagePlugin,
} from "../fixtures/plugins"

function classifying(name: string, extKind: string, derivedBy = `${name}:hit`): FrameworkPlugin {
  return stubFrameworkPlugin(name, { classifySymbol: () => ({ extKind, derivedBy }) })
}

function dropping(name: string, reason = name): FrameworkPlugin {
  return stubFrameworkPlugin(name, { symbolDropHint: () => ({ reason, category: "B" }) })
}

describe("runFilePipeline — framework classification", () => {
  it("takes the first framework's classification and asks no later one", async () => {
    const asked: string[] = []
    const second = stubFrameworkPlugin("framework-second", {
      classifySymbol: () => {
        asked.push("framework-second")
        return { extKind: "framework:second:role", derivedBy: "framework-second:hit" }
      },
    })

    const { symbols } = await extractOneSymbol({
      frameworks: [classifying("framework-first", "framework:first:role"), second],
    })

    expect(symbols[0]?.extKind).toBe("framework:first:role")
    expect(symbols[0]?.derivedBy).toEqual(["framework-first:hit"])
    expect(asked).toEqual([])
  })

  it("falls through a framework that classifies nothing to the next", async () => {
    const { symbols } = await extractOneSymbol({
      frameworks: [
        stubFrameworkPlugin("framework-null"),
        classifying("framework-hit", "framework:hit:role"),
      ],
    })
    expect(symbols[0]?.extKind).toBe("framework:hit:role")
  })

  it("hands the classifier the file's import edges", async () => {
    const seen: (readonly ImportEdge[])[] = []
    const watching = stubFrameworkPlugin("framework-imports", {
      classifySymbol: (_symbol, ctx) => {
        seen.push(ctx.imports)
        return null
      },
    })
    const imports: ImportEdge[] = [
      { source: "@nestjs/common", symbols: ["Controller as Ctrl"], line: 1, dynamic: false },
    ]

    const result = await extractOneSymbol({ frameworks: [watching], imports })

    // The very array, not a copy: a plugin may memoize per file on its identity.
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBe(result.imports)
  })

  it("marks the decorator the winning classification names as a boundary", async () => {
    const candidate = stubCandidate("Fn", {
      decorators: [
        { name: "Controller", raw: "@Controller()", arguments: [], boundary: false, line: 1 },
        { name: "Injectable", raw: "@Injectable()", arguments: [], boundary: false, line: 2 },
      ],
    })
    const framework = stubFrameworkPlugin("framework-boundary", {
      classifySymbol: () => ({
        extKind: "framework:hit:controller",
        decoratorBoundaries: { Controller: true },
        derivedBy: "framework-boundary:hit",
      }),
    })

    const { symbols } = await extractOneSymbol({ candidate, frameworks: [framework] })

    expect(symbols[0]?.decorators.map((d) => [d.name, d.boundary])).toEqual([
      ["Controller", true],
      ["Injectable", false],
    ])
  })

  it("splits a `;`-joined derivedBy into entries, without repeating one the candidate has", async () => {
    const candidate = stubCandidate("Fn", { derivedBy: ["framework:next:page"] })
    const framework = classifying(
      "framework-compound",
      "framework:next:page",
      "framework:next:page;framework:next:client-component",
    )

    const { symbols } = await extractOneSymbol({ candidate, frameworks: [framework] })

    expect(symbols[0]?.derivedBy).toEqual([
      "framework:next:page",
      "framework:next:client-component",
    ])
  })

  it("records the middleware the winning classification names, normalized and without empty names", async () => {
    const framework = stubFrameworkPlugin("framework-route", {
      classifySymbol: () => ({
        extKind: "framework:express:route",
        derivedBy: "framework-route:hit",
        middleware: ["requireAdmin", "", "caf\u0065\u0301", ' requireRole("a \n  b") ', " \t "],
      }),
    })

    const { symbols } = await extractOneSymbol({ frameworks: [framework] })

    expect(symbols[0]?.middleware).toEqual(["requireAdmin", "caf\u00e9", 'requireRole("a b")'])
  })

  it.each<[string, string[] | undefined]>([
    ["names none", undefined],
    ["names an empty list", []],
    ["names only empty names", ["", "  "]],
  ])("leaves the middleware out when the classification %s", async (_label, middleware) => {
    const framework = stubFrameworkPlugin("framework-route", {
      classifySymbol: () => ({
        extKind: "framework:express:route",
        derivedBy: "framework-route:hit",
        ...(middleware === undefined ? {} : { middleware }),
      }),
    })

    const { symbols } = await extractOneSymbol({ frameworks: [framework] })

    expect(symbols[0]).not.toHaveProperty("middleware")
  })

  it("adds the winning classification's calls by line, after the body's on a shared line, in NFC and without blank targets", async () => {
    const framework = stubFrameworkPlugin("framework-procedure", {
      classifySymbol: () => ({
        extKind: "framework:trpc:procedure",
        derivedBy: "framework-procedure:hit",
        calls: [
          { target: "protectedProcedure", line: 2 },
          { target: "", line: 3 },
          { target: "  ", line: 3 },
          { target: "caf\u0065\u0301", line: 1 },
        ],
      }),
    })
    const body = {
      rules: [],
      calls: [makeCall({ target: "protectedProcedure.mutation", line: 2 })],
    }

    const { symbols } = await extractOneSymbol({ frameworks: [framework], body })

    expect(symbols[0]?.calls).toEqual([
      { target: "caf\u00e9", line: 1, resolved: null },
      { target: "protectedProcedure.mutation", line: 2, resolved: null },
      { target: "protectedProcedure", line: 2, resolved: null },
    ])
  })

  it("adds no call the body already makes on the line", async () => {
    const framework = stubFrameworkPlugin("framework-urls", {
      classifySymbol: () => ({
        extKind: "framework:urls:router",
        derivedBy: "framework-urls:hit",
        calls: [
          { target: "include", line: 2 },
          { target: "include", line: 3 },
        ],
      }),
    })
    const body = { rules: [], calls: [makeCall({ target: "include", line: 2 })] }

    const { symbols } = await extractOneSymbol({ frameworks: [framework], body })

    expect(symbols[0]?.calls.map(({ target, line }) => [target, line])).toEqual([
      ["include", 2],
      ["include", 3],
    ])
  })

  it("keeps the added calls as calls, past the Category C drop and every effect plugin", async () => {
    const framework = stubFrameworkPlugin("framework-procedure", {
      classifySymbol: () => ({
        extKind: "framework:trpc:procedure",
        derivedBy: "framework-procedure:hit",
        calls: [
          { target: "console.log", line: 1 },
          { target: "prisma.user.findMany", line: 2 },
        ],
      }),
    })
    const classifiesEverything = stubEffectsPlugin("effects-everything", () => ({
      effectId: "db.read",
      confidence: "high",
      derivedBy: "effects-everything:any",
    }))

    const { symbols } = await extractOneSymbol({
      frameworks: [framework],
      effects: [classifiesEverything],
    })

    expect(symbols[0]?.calls.map((call) => call.target)).toEqual([
      "console.log",
      "prisma.user.findMany",
    ])
    expect(symbols[0]?.effects).toEqual([])
  })

  it.each<[string, readonly FrameworkPlugin[], Confidence]>([
    [
      "the winning classifier's confidence",
      [
        stubFrameworkPlugin("framework-medium", {
          classifySymbol: () => ({
            extKind: "framework:express:middleware",
            derivedBy: "framework-medium:hit",
            confidence: "medium",
          }),
        }),
      ],
      "medium",
    ],
    ["high when no framework classifies", [], "high"],
    [
      "high when the winning classifier states none",
      [classifying("framework-silent", "framework:nestjs:controller")],
      "high",
    ],
  ])("gives the Symbol %s", async (_label, frameworks, confidence) => {
    const { symbols } = await extractOneSymbol({ frameworks })
    expect(symbols[0]?.confidence).toBe(confidence)
  })
})

function providing(name: string, frameworks: readonly string[]): FrameworkPlugin {
  const plugin = stubFrameworkPlugin(name, {
    classifySymbol: () => ({ extKind: `framework:${name}:role`, derivedBy: `${name}:hit` }),
    symbolDropHint: () => ({ reason: name, category: "B" }),
  })
  const { provides } = plugin.manifest
  return {
    ...plugin,
    manifest: { ...plugin.manifest, provides: { ...provides, frameworks: [...frameworks] } },
  }
}

function inComponent(frameworks: readonly string[], root = "apps/api"): FileComponent {
  return { id: componentId("api"), root: relativePath(root), frameworks }
}

function under(root: string, frameworks: readonly string[], from?: string): FilePackage {
  return {
    root: relativePath(root),
    frameworks,
    ...(from === undefined ? {} : { frameworksFrom: relativePath(from) }),
  }
}

describe("runFilePipeline — the frameworks the evidence for the file records", () => {
  it.each<[string, readonly string[], FileComponent | null, FilePackage | null, boolean]>([
    ["a file no Component holds, under no package", ["react"], null, null, true],
    ["a Component recording no framework", ["react"], inComponent([]), null, true],
    [
      "a Component recording the plugin's framework",
      ["react"],
      inComponent(["express", "react"]),
      null,
      true,
    ],
    [
      "a Component naming the plugin itself",
      ["react"],
      inComponent(["express", "react-plugin"]),
      null,
      true,
    ],
    [
      "a Component recording only another framework",
      ["react"],
      inComponent(["express"]),
      null,
      false,
    ],
    ...(["nextjs", "react-router", "remix"] as const).map(
      (built): [string, readonly string[], FileComponent, null, boolean] => [
        `a Component recording ${built}, which is built on the plugin's framework`,
        ["react"],
        inComponent([built]),
        null,
        true,
      ],
    ),
    [
      "a Component recording Nuxt, which is built on Nitro",
      ["nitro"],
      inComponent(["nuxt"]),
      null,
      true,
    ],
    ["a Component recording Nitro alone", ["nuxt"], inComponent(["nitro"]), null, false],
    [
      "a Component recording SvelteKit, for a plugin providing the Svelte it builds on",
      ["svelte"],
      inComponent(["sveltekit"]),
      null,
      true,
    ],
    [
      "a Component recording Svelte alone, for a plugin providing SvelteKit",
      ["sveltekit"],
      inComponent(["svelte"]),
      null,
      false,
    ],
    ["a plugin providing no framework", [], inComponent(["express"]), null, true],
    [
      "a plugin providing a framework detection never records",
      ["acme"],
      inComponent(["express"]),
      null,
      true,
    ],
    [
      "a plugin providing one framework detection records and one it never does",
      ["react", "acme"],
      inComponent(["express"]),
      null,
      true,
    ],
    [
      "a package below the Component's root depending on the plugin's framework",
      ["react"],
      inComponent(["express"], "."),
      under("client", ["react"]),
      true,
    ],
    [
      "a package below the Component's root depending on another framework",
      ["express"],
      inComponent(["express"], "."),
      under("client", ["react"]),
      false,
    ],
    [
      "a package below the Component's root depending on no framework",
      ["express"],
      inComponent(["react"], "."),
      under("tools", []),
      true,
    ],
    [
      "a package declaring no dependency, below the Component's root",
      ["react"],
      inComponent(["express"]),
      under("apps/api/scripts", ["express"], "apps/api"),
      false,
    ],
    [
      "one below another package the Component's root holds",
      ["react"],
      inComponent(["express"]),
      under("apps/api/tools/esm", ["react"], "apps/api/tools"),
      true,
    ],
    [
      "one whose only declaring package lies above the Component's root",
      ["react"],
      inComponent(["express"]),
      under("apps/api/scripts", ["react"], "."),
      false,
    ],
    [
      "one of a file no Component holds",
      ["react"],
      null,
      under("scripts", ["express"], "."),
      false,
    ],
    [
      "the Component's own package, whose record the Component's replaces",
      ["react"],
      inComponent(["express"]),
      under("apps/api", ["react"]),
      false,
    ],
    [
      "a package above the Component's root",
      ["react"],
      inComponent(["express"]),
      under(".", ["react"]),
      false,
    ],
    [
      "a package of a file no Component holds",
      ["react"],
      null,
      under("scripts", ["express"]),
      false,
    ],
  ])(
    "for %s, the plugin classifies and drops: %s",
    async (_case, frameworks, component, nearestPackage, runs) => {
      const { symbols } = await extractOneSymbol({
        frameworks: [providing("react-plugin", frameworks)],
        component,
        nearestPackage,
      })
      expect(symbols[0]?.extKind ?? null).toBe(runs ? "framework:react-plugin:role" : null)
      expect(symbols[0]?.dropped).toBe(runs)
    },
  )

  it("hands an effect plugin the frameworks the file's own package records", async () => {
    const seen: ClassifyContext["frameworks"][] = []
    await extractOneSymbol({
      component: inComponent(["express"]),
      nearestPackage: under("apps/api/web", ["nuxt", "vue"]),
      body: { rules: [], calls: [makeCall({ target: "load" })] },
      effects: [
        stubEffectsPlugin("effects-stub", (_call, ctx) => {
          seen.push(ctx.frameworks)
          return null
        }),
      ],
    })
    expect(seen).toEqual([["nuxt", "vue"]])
  })

  it("runs a frameworkHints entry wherever the evidence leaves its framework out", async () => {
    const { symbols } = await extractOneSymbol({
      frameworks: [providing("hint-express", ["express"])],
      component: inComponent(["react"]),
      registry: { ...noopRegistry, isHint: (name) => name === "hint-express" },
    })
    expect(symbols[0]?.extKind).toBe("framework:hint-express:role")
  })

  describe("for a framework left out of the record", () => {
    const elysia = providing("elysia-plugin", ["elysia"])
    const detecting: VocabRegistry = {
      ...noopRegistry,
      listFrameworkDetection: () => [
        { dependency: "elysia", framework: "elysia", implies: [], owner: elysia.manifest },
      ],
    }

    it.each<[string, VocabRegistry, boolean]>([
      ["no registered plugin detects", noopRegistry, true],
      ["a registered plugin detects through a dependency", detecting, false],
    ])("that %s, the plugin classifies: %s", async (_case, registry, runs) => {
      const { symbols } = await extractOneSymbol({
        frameworks: [elysia],
        component: inComponent(["react"]),
        registry,
      })
      expect(symbols[0]?.extKind ?? null).toBe(runs ? "framework:elysia-plugin:role" : null)
    })
  })

  it.each<[string, readonly string[], boolean]>([
    ["alone", ["fastapi"], true],
    ["beside one of a package.json", ["express", "fastapi"], false],
  ])(
    "reads a framework a language's own manifest records %s as evidence of no other",
    async (_case, recorded, runs) => {
      const python = stubLanguagePlugin().manifest
      const { symbols } = await extractOneSymbol({
        frameworks: [providing("react-plugin", ["react"])],
        component: inComponent(recorded),
        registry: {
          ...noopRegistry,
          listPlugins: () => [
            {
              ...python,
              provides: {
                ...python.provides,
                workspaceDetectors: [
                  { tool: "uv", markers: ["pyproject.toml"], frameworks: ["fastapi"] },
                ],
              },
            },
          ],
        },
      })
      expect(symbols[0]?.extKind ?? null).toBe(runs ? "framework:react-plugin:role" : null)
    },
  )

  describe("for a recorded framework a plugin's detection says is built on another", () => {
    const gatsby = providing("gatsby-plugin", ["gatsby"])
    const detectingGatsby = (implies: string[]): VocabRegistry => ({
      ...noopRegistry,
      listFrameworkDetection: () => [
        { dependency: "gatsby", framework: "gatsby", implies, owner: gatsby.manifest },
      ],
    })

    it.each<[string, string[], boolean]>([
      ["names no framework it is built on", [], false],
      ["implies react", ["react"], true],
    ])("where the entry %s, the React plugin classifies: %s", async (_case, implies, runs) => {
      const { symbols } = await extractOneSymbol({
        frameworks: [providing("react-plugin", ["react"])],
        component: inComponent(["gatsby"]),
        registry: detectingGatsby(implies),
      })
      expect(symbols[0]?.extKind ?? null).toBe(runs ? "framework:react-plugin:role" : null)
    })
  })

  it("passes a ruled-out plugin by for the next one, and hands each the file's Component and package", async () => {
    const seen: [FileComponent | null, FilePackage | null][] = []
    const express = stubFrameworkPlugin("express-plugin", {
      classifySymbol: (_symbol, ctx) => {
        seen.push([ctx.component, ctx.nearestPackage])
        return { extKind: "framework:express:role", derivedBy: "express-plugin:hit" }
      },
    })
    const component = inComponent(["express"])
    const nearestPackage = under("apps/api", ["express"])
    const { symbols } = await extractOneSymbol({
      frameworks: [providing("react-plugin", ["react"]), express],
      component,
      nearestPackage,
    })
    expect(symbols[0]?.extKind).toBe("framework:express:role")
    expect(seen).toEqual([[component, nearestPackage]])
  })
})

describe("runFilePipeline — drop decisions", () => {
  it("asks a framework that did not classify the Symbol, and shows it the winning classification", async () => {
    const seen: (string | null)[] = []
    const dropper = stubFrameworkPlugin("framework-dropper", {
      symbolDropHint: (symbol) => {
        seen.push(symbol.extKind)
        return { reason: "dropper says so", category: "B" }
      },
    })

    const { symbols } = await extractOneSymbol({
      frameworks: [classifying("framework-classifier", "framework:first:role"), dropper],
    })

    expect(seen).toEqual(["framework:first:role"])
    expect(symbols[0]?.dropped).toBe(true)
    expect(symbols[0]?.dropReason).toBe("dropper says so")
  })

  it("keeps no middleware and no added call on a dropped Symbol, as it keeps no rules", async () => {
    const framework = stubFrameworkPlugin("framework-route", {
      classifySymbol: () => ({
        extKind: "framework:express:route",
        derivedBy: "framework-route:hit",
        middleware: ["requireAdmin"],
        calls: [{ target: "requireAdmin", line: 1 }],
      }),
      symbolDropHint: () => ({ reason: "generated", category: "B" }),
    })

    const { symbols } = await extractOneSymbol({ frameworks: [framework] })

    expect(symbols[0]?.dropped).toBe(true)
    expect(symbols[0]).not.toHaveProperty("middleware")
    expect(symbols[0]?.calls).toEqual([])
  })

  it("hands on what an added call's receiver is, but of a call the body makes on its line too", async () => {
    const framework = stubFrameworkPlugin("framework-guards", {
      classifySymbol: () => ({
        derivedBy: "framework-guards:hit",
        calls: [
          { target: "guards.admin", line: 1, receiverType: "Guards" },
          { target: "made.owner", line: 2, receiverCall: { target: "makeGuards", line: 1 } },
          { target: "guards.none", line: 3 },
          { target: "guards.called", line: 4, receiverType: "Guards" },
        ],
      }),
    })
    const result = await extractOneSymbol({
      frameworks: [framework],
      language: {
        walkBody: () => ({ rules: [], calls: [makeCall({ target: "guards.called", line: 4 })] }),
      },
    })

    const [symbol] = result.symbols
    const key = (target: string, line: number) => makeSymbolCallKey(symbol?.id ?? "", line, target)
    expect(symbol?.calls.map(({ target }) => target)).toEqual([
      "guards.admin",
      "made.owner",
      "guards.none",
      "guards.called",
    ])
    expect(result.declaredReceiverTypes).toEqual([[key("guards.admin", 1), "Guards"]])
    expect(result.receiverCalls).toEqual([
      [key("made.owner", 2), makeCallSiteKey(symbol?.source.file ?? "", 1, "makeGuards")],
    ])
    expect(result.localHeads).toEqual([key("guards.admin", 1), key("made.owner", 2)])
  })

  it("hands on what a container injects and registers, in NFC, though a rule drops the Symbol", async () => {
    const decomposed = "Cafe\u0301"
    const framework = stubFrameworkPlugin("framework-container", {
      classifySymbol: () => ({
        derivedBy: "framework-container:hit",
        injections: [
          { member: decomposed, token: { name: `${decomposed}Token` } },
          { member: "", token: { name: "EMPTY_MEMBER" } },
          { member: "unnamed", token: { name: "" } },
          { member: "legacy", token: { literal: decomposed } },
        ],
        providers: [
          { token: { name: "REPO" }, provides: { class: decomposed } },
          { token: { name: "ALIAS" }, provides: { token: { name: "REPO" } } },
          { token: { name: "VALUE" }, provides: null },
          { token: { name: "UNNAMED" }, provides: { class: "" } },
          { token: { name: "" }, provides: { class: "Unregistered" } },
        ],
      }),
      symbolDropHint: () => ({ reason: "generated", category: "B" }),
    })

    const result = await extractOneSymbol({ frameworks: [framework] })

    const composed = "Caf\u00e9"
    expect(result.symbols[0]?.dropped).toBe(true)
    expect(result.injections).toEqual([
      [
        result.symbols[0]?.id,
        [
          { member: composed, token: { name: `${composed}Token` } },
          { member: "legacy", token: { literal: composed } },
        ],
      ],
    ])
    expect(result.providers).toEqual([
      [
        result.symbols[0]?.id,
        [
          { token: { name: "REPO" }, provides: { class: composed } },
          { token: { name: "ALIAS" }, provides: { token: { name: "REPO" } } },
          { token: { name: "VALUE" }, provides: null },
          { token: { name: "UNNAMED" }, provides: null },
        ],
      ],
    ])
  })

  it.each<[string, SymbolCandidate, readonly FrameworkPlugin[], string | null]>([
    [
      "the core shape rules ahead of every plugin",
      stubCandidate("Shape", { kind: "interface" }),
      [dropping("framework-a")],
      "interface (data model)",
    ],
    [
      "the first framework, in list order",
      stubCandidate("Fn"),
      [dropping("framework-a"), dropping("framework-b")],
      "framework-a",
    ],
    [
      "a framework ahead of the language plugin",
      stubCandidate("Fn"),
      [dropping("framework-a")],
      "framework-a",
    ],
    [
      "the language plugin when no framework drops it",
      stubCandidate("Fn"),
      [stubFrameworkPlugin()],
      "language",
    ],
  ])("takes the drop reason from %s", async (_label, candidate, frameworks, reason) => {
    const { symbols } = await extractOneSymbol({
      candidate,
      frameworks,
      language: { symbolDropHint: () => ({ reason: "language", category: "B" }) },
    })
    expect(symbols[0]?.dropReason).toBe(reason)
  })

  it("keeps the Symbol when no rule and no plugin drops it", async () => {
    const keeping = stubFrameworkPlugin("framework-keeps", { symbolDropHint: () => null })
    const { symbols } = await extractOneSymbol({ frameworks: [keeping] })
    expect(symbols[0]?.dropped).toBe(false)
    expect(symbols[0]?.dropReason).toBeNull()
  })
})
