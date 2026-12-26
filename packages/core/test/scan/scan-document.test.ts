import { readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  component,
  errorFrom,
  irSchemaViolations,
  makeCall,
  noopRegistry,
  recordingLogger,
  relativePath,
  spend,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { LangManifest, LanguagePlugin, VocabRegistry } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { CoreError, logicFingerprint, serializeCanonical, writeCanonicalIR } from "../../src"
import {
  langManifest,
  oneSymbolPerFile,
  scanStubs,
  stubCandidate,
  stubEffectsPlugin,
  stubFrameworkPlugin,
  stubLanguagePlugin,
} from "../fixtures/plugins"

const workspace = useScratchWorkspace("scan-document")

/** `a.stub` declares `helper`, which writes, and `caller`, which calls `helper` on lines 2 and 3. */
async function callerAndHelper() {
  await workspace.writeSource("a.stub", "a")
  const language = stubLanguagePlugin({
    extractSymbols: () => [
      stubCandidate("caller", { file: "a.stub" }),
      stubCandidate("helper", { file: "a.stub" }),
    ],
    walkBody: (symbol) => ({
      rules: [],
      calls:
        symbol.name === "caller"
          ? [makeCall({ target: "helper", line: 2 }), makeCall({ target: "helper", line: 3 })]
          : [makeCall({ target: "db.save", line: 7 })],
    }),
  })
  const writes = stubEffectsPlugin("effects-db", (call) =>
    call.target === "db.save"
      ? { effectId: "db.write", confidence: "high", derivedBy: "effects-db:save" }
      : null,
  )
  return scanStubs(workspace.root, { languages: [language], effects: [writes] })
}

describe("scan — what it refuses", () => {
  it("refuses a workspace root that is not absolute", async () => {
    const error = await errorFrom(CoreError, () => scanStubs("relative/root"))
    expect(error.code).toBe("scan-workspace-not-absolute")
  })

  it.each([
    ["listFrameworkDetection", "reads for the frameworks plugins add to Component detection"],
    ["assertDerivedByDeclared", "checks which plugin a classification is attributed to with"],
  ] as const)(
    "refuses a registry older than it, with no %s, naming the package to update",
    async (method, use) => {
      const { [method]: _, ...outdated } = noopRegistry
      const error = await errorFrom(CoreError, () =>
        scanStubs(workspace.root, { registry: outdated as VocabRegistry }),
      )
      expect(error.code).toBe("scan-registry-outdated")
      expect(error.message).toBe(
        `The host's plugin registry has no ${method}, which this @aburi/core ${use}. Update @aburi/plugin-registry to the version released with this @aburi/core.`,
      )
    },
  )

  const LANGUAGE_ID =
    'in its manifest: the manifest names the <language> token its Symbol ids open with, e.g. "ts". If the plugin object sets languageId, move it into the manifest.'
  const REVISION_FORM =
    'a grammar revision is "<grammar-package>@<MAJOR.MINOR.PATCH>", e.g. "tree-sitter-typescript@0.23.2"'

  // The type system holds every manifest to its shape; a plugin built without it is not.
  it.each<[string, readonly string[], (manifest: LangManifest) => void, string]>([
    [
      "declares no languageId, with no file of its",
      [],
      (manifest) => Reflect.deleteProperty(manifest, "languageId"),
      `declares no languageId ${LANGUAGE_ID}`,
    ],
    [
      "declares no languageId, with a file of its",
      ["a.stub"],
      (manifest) => Reflect.deleteProperty(manifest, "languageId"),
      `declares no languageId ${LANGUAGE_ID}`,
    ],
    [
      "declares a languageId that is not a string",
      ["a.stub"],
      (manifest) => Reflect.set(manifest, "languageId", 7),
      `declares languageId 7, which is not a string ${LANGUAGE_ID}`,
    ],
    [
      "declares a grammarRevision with no version",
      ["a.stub"],
      (manifest) => Object.assign(manifest, { grammarRevision: "tree-sitter-stub" }),
      `declares grammarRevision "tree-sitter-stub" in its manifest, but ${REVISION_FORM}.`,
    ],
    [
      "declares a grammarRevision with a version range",
      ["a.stub"],
      (manifest) => Object.assign(manifest, { grammarRevision: "tree-sitter-stub@^1.0.0" }),
      `declares grammarRevision "tree-sitter-stub@^1.0.0" in its manifest, but ${REVISION_FORM}.`,
    ],
    [
      "declares a grammarRevision that is not a string",
      ["a.stub"],
      (manifest) => Reflect.set(manifest, "grammarRevision", 1),
      `declares grammarRevision 1 in its manifest, but ${REVISION_FORM}.`,
    ],
    [
      "declares a null grammarRevision, as the IR writes a plugin that has none",
      ["a.stub"],
      (manifest) => Reflect.set(manifest, "grammarRevision", null),
      `declares grammarRevision null in its manifest, but ${REVISION_FORM}.`,
    ],
    [
      "declares no grammarRevision, at a version whose suffix the revision form does not take",
      ["a.stub"],
      (manifest) => Object.assign(manifest, { version: "1.0.0-rc~1" }),
      `declares no grammarRevision, so its revision would be "lang-stub@1.0.0-rc~1", but ${REVISION_FORM}. Declare the plugin's grammarRevision in its manifest.`,
    ],
  ])(
    "refuses a language plugin whose manifest %s, before parsing anything",
    async (_, files, corrupt, says) => {
      for (const file of files) await workspace.writeSource(file, file)
      const parsed: string[] = []
      const language = stubLanguagePlugin({
        parseFile: async (file) => {
          parsed.push(file.path)
          return { tree: {}, errors: [], imports: [] }
        },
      })
      corrupt(language.manifest)

      const error = await errorFrom(CoreError, () =>
        scanStubs(workspace.root, { languages: [language] }),
      )

      expect(error).toMatchObject({ code: "scan-plugin-misconfigured", value: "lang-stub" })
      expect(error.message).toBe(`Language plugin "lang-stub" ${says}`)
      expect(parsed).toEqual([])
    },
  )
})

describe("scan — the Document it assembles", () => {
  it("names the generator, and every plugin sorted by name with the grammar a language declares", async () => {
    const { ir } = await scanStubs(workspace.root, {
      languages: [
        stubLanguagePlugin({
          manifest: { ...langManifest("lang-zeta"), grammarRevision: "tree-sitter-zeta@0.4.1" },
        }),
      ],
      frameworks: [stubFrameworkPlugin("framework-mid")],
      effects: [stubEffectsPlugin("effects-alpha", () => null)],
    })

    expect(ir.generator).toEqual({
      name: "@aburi/core",
      version: "0.0.0",
      plugins: [
        { name: "effects-alpha", type: "effects", version: "0.0.0", grammarRevision: null },
        { name: "framework-mid", type: "framework", version: "0.0.0", grammarRevision: null },
        {
          name: "lang-zeta",
          type: "lang",
          version: "0.0.0",
          grammarRevision: "tree-sitter-zeta@0.4.1",
        },
      ],
    })
  })

  it.each([
    ["0.6.0", "lang-zeta@0.6.0"],
    ["2.0.0-rc.1", "lang-zeta@2.0.0-rc.1"],
    ["2.0.0-rc.1+build.7", "lang-zeta@2.0.0-rc.1"],
    ["1.4.0+exp", "lang-zeta@1.4.0"],
  ])(
    "records a language that declares no grammar, at version %s, as its own release %s",
    async (version, grammarRevision) => {
      const { ir } = await scanStubs(workspace.root, {
        languages: [stubLanguagePlugin({ manifest: { ...langManifest("lang-zeta"), version } })],
      })

      expect(ir.generator.plugins).toEqual([
        { name: "lang-zeta", type: "lang", version, grammarRevision },
      ])
      expect(irSchemaViolations(ir)).toEqual([])
    },
  )

  it("takes the generator's name and version from the caller", async () => {
    const { ir } = await scanStubs(workspace.root, {
      generator: { name: "aburi", version: "1.2.3" },
    })
    expect([ir.generator.name, ir.generator.version]).toEqual(["aburi", "1.2.3"])
  })

  it("lists each language once, sorted, beside the workspace managers it was given", async () => {
    const other = stubLanguagePlugin({
      manifest: langManifest("lang-other", "other"),
      fileExtensions: [".other"],
    })
    const managers = [{ tool: "pnpm", roots: [relativePath("apps/a")] }]
    const { ir } = await scanStubs(workspace.root, {
      languages: [stubLanguagePlugin(), other],
      workspaceManagers: managers,
    })

    expect(ir.workspace).toEqual({ root: ".", managers, languages: ["other", "stub"] })
  })

  it("sorts the components by id, and writes an absent description as null", async () => {
    const { description: _omitted, ...web } = component({
      id: "web",
      name: "web",
      roots: ["apps/web"],
    })
    const api = component({ id: "api", name: "api", roots: ["apps/api"], description: "orders" })

    const { ir } = await scanStubs(workspace.root, { components: [web, api] })

    expect(ir.components.map((c) => [c.id, c.description])).toEqual([
      ["api", "orders"],
      ["web", null],
    ])
  })

  it("writes a Component's publicApi sorted by code unit, each entry once", async () => {
    const app = component({
      id: "app",
      name: "app",
      publicApi: ["src/z/**", "src/a/**", "src/z/**", "src/Z/**"],
    })

    const { ir } = await scanStubs(workspace.root, { components: [app] })

    expect(ir.components[0]?.publicApi).toEqual(["src/Z/**", "src/a/**", "src/z/**"])
  })

  it("collapses repeated calls between two Symbols into one outbound dependency", async () => {
    const { ir } = await callerAndHelper()

    expect(
      ir.symbols.find((s) => s.name === "caller")?.calls.map((c) => [c.line, c.resolved]),
    ).toEqual([
      [2, "stub:a.stub#helper"],
      [3, "stub:a.stub#helper"],
    ])
    expect(ir.dependencies).toEqual([
      {
        from: "stub:a.stub#caller",
        to: "stub:a.stub#helper",
        via: "call",
        direction: "outbound",
        effect: null,
      },
    ])
  })

  it("keeps each kept Symbol's logic fingerprint in step with the effects it inherited", async () => {
    const { ir } = await callerAndHelper()
    const caller = ir.symbols.find((s) => s.name === "caller")

    expect(caller?.effects.map((e) => [e.id, e.propagated])).toEqual([["db.write", true]])
    for (const symbol of ir.symbols) expect(symbol.fingerprint.logic).toBe(logicFingerprint(symbol))
  })

  it("records a classifier that overran its budget in the stats, by plugin, Symbol and budget", async () => {
    await workspace.writeSource("a.stub", "a")
    const slow = stubEffectsPlugin("effects-slow", () => {
      spend(30)
      return null
    })
    const language = oneSymbolPerFile({
      walkBody: () => ({ rules: [], calls: [makeCall({ target: "db.query" })] }),
    })

    const { ir } = await scanStubs(workspace.root, {
      config: { classifyTimeoutMs: 10 },
      languages: [language],
      effects: [slow],
    })

    expect(ir.stats.effectClassifyTimeouts).toEqual([
      { plugin: "effects-slow", symbolId: "stub:a.stub#a_stub", timeoutMs: 10 },
    ])
  })

  it("leaves out the files a language plugin drops, uncounted", async () => {
    await workspace.writeSource("a.stub", "a")
    await workspace.writeSource("gen/b.stub", "b")
    const { ir } = await scanStubs(workspace.root, {
      languages: [oneSymbolPerFile({ fileDropPatterns: ["gen/**"] })],
    })

    expect(ir.symbols.map((s) => s.source.file)).toEqual(["a.stub"])
    expect(ir.stats.totalFiles).toBe(1)
  })

  it("leaves out the files of a directory its caller passes over, uncounted", async () => {
    await workspace.writeSource("src/a.stub", "a")
    await workspace.writeSource("site/viewer.stub", "v")

    const { ir } = await scanStubs(workspace.root, {
      languages: [oneSymbolPerFile()],
      passesOverDirectory: async (_directory, names) => names.includes("viewer.stub"),
    })

    expect(ir.symbols.map((symbol) => symbol.source.file)).toEqual(["src/a.stub"])
    expect(ir.stats.totalFiles).toBe(1)
  })

  it("reads a file whose extension its plugin declared in another Unicode form", async () => {
    await workspace.writeSource("a.t\u015b", "a")
    const parsed: string[] = []
    const language = stubLanguagePlugin({
      fileExtensions: [".ts\u0301"],
      parseFile: async (file) => {
        parsed.push(file.path)
        return { tree: {}, errors: [], imports: [] }
      },
    })

    const { skipped } = await scanStubs(workspace.root, { languages: [language] })

    expect(parsed).toEqual(["a.t\u015b"])
    expect(skipped).toEqual([])
  })
})

describe("scan — a plugin that does not free its parse trees", () => {
  it("is warned about once, then counted, and every file still reaches the Document", async () => {
    for (const name of ["a", "b", "c"]) await workspace.writeSource(`${name}.stub`, name)
    const logger = recordingLogger()
    const leaking: LanguagePlugin = {
      ...oneSymbolPerFile(),
      releaseTree: () => {
        throw new Error("heap is gone")
      },
    }

    const { ir, treeReleaseFailures } = await scanStubs(workspace.root, {
      languages: [leaking],
      logger,
    })

    expect(ir.symbols).toHaveLength(3)
    expect(treeReleaseFailures.map((f) => f.file)).toEqual(["a.stub", "b.stub", "c.stub"])
    expect(logger.warnings).toEqual([
      expect.stringContaining(
        "Plugin lang-stub did not release the parse tree for a.stub: heap is gone.",
      ),
      "Plugin lang-stub failed to release 3 parse trees over this run.",
    ])
  })
})

describe("scan — declarations outside the endpoint grammar", () => {
  it("leaves each out, warned about once for each plugin, then counted", async () => {
    for (const name of ["a", "b", "c"]) await workspace.writeSource(`${name}.stub`, name)
    const logger = recordingLogger()
    const language = oneSymbolPerFile({
      walkBody: () => ({ rules: [], calls: [makeCall({ target: "fetch", line: 2 })] }),
    })
    const framework = stubFrameworkPlugin("framework-stub", {
      classifySymbol: (symbol) => ({
        extKind: "framework:stub:route",
        derivedBy: "framework-stub",
        confidence: "high",
        routes:
          symbol.source.file === "c.stub"
            ? ("GET /x" as never)
            : [
                { kind: "endpoint", protocol: "http", method: "GET", path: "/users/{id" },
                { kind: "endpoint", protocol: "http", method: "GET", path: "/users" },
              ],
      }),
    })
    const fetching = stubEffectsPlugin("effects-fetch", () => ({
      effectId: "network.http",
      confidence: "high",
      derivedBy: "effects-fetch",
      request: { protocol: "http", method: "GET /", url: "/users" } as never,
    }))

    const { ir } = await scanStubs(workspace.root, {
      languages: [language],
      frameworks: [framework],
      effects: [fetching],
      logger,
    })

    expect(ir.symbols.map((symbol) => symbol.routes?.map((route) => route.path))).toEqual([
      ["*/users"],
      ["*/users"],
      undefined,
    ])
    expect(ir.symbols.flatMap((symbol) => symbol.effects.map((each) => each.request))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    expect(logger.warnings).toEqual([
      'Plugin framework-stub declared a route on stub:a.stub#a_stub that the scan leaves out, since its path is outside the http route grammar: {"kind":"endpoint","protocol":"http","method":"GET","path":"/users/{id"}.',
      'Plugin effects-fetch declared a request for fetch at a.stub:2 that the scan leaves out, since its method is outside the http grammar: {"protocol":"http","method":"GET /","url":"/users"}.',
      "Plugin framework-stub declared 3 routes, requests or lists of clauses that the scan leaves out over this run.",
      "Plugin effects-fetch declared 3 routes, requests or lists of clauses that the scan leaves out over this run.",
    ])
    expect(logger.debugs.map((each) => each.message)).toContain(
      'scan/endpoints: Plugin framework-stub declared routes on stub:c.stub#c_stub that are no list, so the scan leaves them out: "GET /x".',
    )
  })
})

describe("writeCanonicalIR", () => {
  it.each(["pretty", "compact"] as const)(
    "writes the %s canonical bytes, creating the directory, and returns them",
    async (format) => {
      await workspace.writeSource("a.stub", "a")
      const { ir } = await scanStubs(workspace.root, { languages: [oneSymbolPerFile()] })
      const out = join(workspace.root, "out", "deep", "aburi.ir.json")

      const written = await writeCanonicalIR(ir, out, { format })

      expect(written).toBe(serializeCanonical(ir, { format }))
      expect(await readFile(out, "utf8")).toBe(written)
    },
  )

  it("writes pretty bytes when no format is named", async () => {
    const { ir } = await scanStubs(workspace.root)
    const written = await writeCanonicalIR(ir, join(workspace.root, "aburi.ir.json"))
    expect(written).toBe(serializeCanonical(ir, { format: "pretty" }))
  })
})

describe("scan — the clauses an effect plugin reads", () => {
  const scanDeclaring = async (clauses: unknown) => {
    await workspace.writeSource("a.stub", "a")
    const logger = recordingLogger()
    const { ir } = await scanStubs(workspace.root, {
      languages: [
        oneSymbolPerFile({
          walkBody: () => ({ rules: [], calls: [makeCall({ target: "db.delete", line: 2 })] }),
        }),
      ],
      effects: [
        stubEffectsPlugin("effects-stub", () => ({
          effectId: "db.write",
          confidence: "high",
          derivedBy: "effects-stub",
          clauses: clauses as string[],
        })),
      ],
      logger,
    })
    return { effects: ir.symbols.flatMap((symbol) => symbol.effects), warnings: logger.warnings }
  }

  it("are written in code-unit order, in NFC, each as often as it was read", async () => {
    const { effects, warnings } = await scanDeclaring([
      "where",
      "limit",
      "data.cafe\u0301",
      "where",
    ])
    expect(effects.map((each) => each.clauses)).toEqual([
      ["data.caf\u00e9", "limit", "where", "where"],
    ])
    expect(warnings).toEqual([])
  })

  it("are left out where the plugin reads none", async () => {
    const { effects, warnings } = await scanDeclaring([])
    expect(effects).toHaveLength(1)
    expect(effects[0]).not.toHaveProperty("clauses")
    expect(warnings).toEqual([])
  })

  it.each([
    ["no list", "where", 'they are not a list: "where"'],
    [
      "a list with an empty name in it",
      ["where", ""],
      'one of them is not a non-empty string: ["where",""]',
    ],
  ])("are left out with a warning, and the effect kept, for %s", async (_label, declared, why) => {
    const { effects, warnings } = await scanDeclaring(declared)
    expect(effects).toHaveLength(1)
    expect(effects[0]).not.toHaveProperty("clauses")
    expect(warnings).toEqual([
      `Plugin effects-stub declared a list of clauses for db.delete at a.stub:2 that the scan leaves out, since ${why}.`,
    ])
  })
})
