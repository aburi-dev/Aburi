import { mkdir, readdir, readFile, stat, utimes, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { gunzipSync, gzipSync } from "node:zlib"
import {
  component,
  decorator,
  makeCall,
  noopRegistry,
  recordingLogger,
  reexportEdge,
  useScratchWorkspace,
} from "@aburi/test-support"
import type {
  Component,
  Config,
  EffectPlugin,
  ExtKind,
  FrameworkPlugin,
  ImportResolver,
  ImportResolverContext,
  ModuleLayout,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type ExtractionCacheSettings, pruneExtractionCache, serializeCanonical } from "../../src"
import type { WorkspacePackage } from "../../src/component-manifest"
import {
  extractorPool,
  scanStubs,
  stubEffectsPlugin,
  stubFrameworkPlugin,
} from "../fixtures/plugins"
import {
  type Aliases,
  CONSUMER,
  type ModuleLanguage,
  moduleLanguage,
  named,
  newRecorder,
  type StubModules,
  writeModules,
} from "../fixtures/stub-modules"

const workspace = useScratchWorkspace("extraction-cache")
const store = useScratchWorkspace("extraction-cache-store")
const cacheDirectory = (): string => join(store.root, "cache")

const BARREL = "libs/common/index.stub"
const OTHER_BARREL = "libs/other/index.stub"
const UNRELATED = "src/unrelated.stub"
const ALIASES: Aliases = { "@app/common": [BARREL] }
const COMPONENTS = [
  component({ id: "app", name: "app", roots: ["src"] }),
  component({ id: "shared", name: "shared", roots: ["shared"] }),
  component({ id: "api", name: "api", roots: ["api"] }),
]
/** Imported by its name, its manifest naming built output the scan does not read. */
const BUILT = { name: "@acme/built", root: "built", entry: { main: "dist/index.js" } }
const BUILT_OUTPUT = "built/dist/index.js"

const MODULES: StubModules = {
  [CONSUMER]: {
    imports: [named("@app/common", "Decorate")],
    decorators: [decorator({ name: "Decorate" })],
  },
  [BARREL]: { imports: [reexportEdge("@vendor/kit", "Decorate")] },
  [OTHER_BARREL]: { imports: [reexportEdge("@vendor/other", "Decorate")] },
  [UNRELATED]: {},
  "shared/index.stub": { exports: ["make"] },
  "api/index.stub": { exports: ["make"] },
}

/** Gives a Symbol an extKind named after the package its file's first decorator import comes from. */
const originFramework = (): FrameworkPlugin =>
  stubFrameworkPlugin("framework-stub", {
    classifySymbol: (_symbol, ctx) => {
      const origin = ctx.imports.flatMap((edge) => [...(edge.origins?.values() ?? [])])[0]
      if (origin === undefined) return null
      const kind = `framework:stub:${origin.replace(/[^a-z]/g, "")}` as ExtKind
      return { extKind: kind, derivedBy: "framework-stub:origin" }
    },
  })

const TABLE = "src/routes.stub"
/** Modules written without their extension, as Python's are. */
const STUB_LAYOUT: ModuleLayout = { extensions: ["stub"], directoryModule: "index" }

/** A second file reading the table, so each reader is seen to learn what it held. */
const ROUTED = "src/routed.stub"
const READERS: readonly string[] = [CONSUMER, ROUTED]

/** Gives the readers' Symbols an extKind named after the first name the table beside them exports. */
const tableFramework = (): FrameworkPlugin =>
  stubFrameworkPlugin("framework-table", {
    companionFiles: (ctx) => (READERS.includes(ctx.file.path) ? [TABLE] : []),
    classifySymbol: (_symbol, ctx) => {
      if (!READERS.includes(ctx.file.path)) return null
      const table = ctx.companions.get(TABLE)
      const first =
        table === null || table === undefined
          ? "none"
          : ((JSON.parse(table.file.content) as { exports?: string[] }).exports?.[0] ?? "empty")
      return { extKind: `framework:table:${first}` as ExtKind, derivedBy: "framework-table:table" }
    },
  })

/** Reads a call through an imported name as a read or a write by the package the name holds. */
const valueEffects = (): EffectPlugin => ({
  ...stubEffectsPlugin("effects-stub", (_call, ctx) => {
    const value = ctx.file.imports.flatMap((edge) => [...(edge.values?.values() ?? [])])[0]
    if (value === undefined) return null
    const reads = (value.call ?? value.type).source === "@vendor/http"
    return { effectId: reads ? "db.read" : "db.write", confidence: "high", derivedBy: "stub:value" }
  }),
  readsImportedValues: true,
})

interface ScanOptions {
  readonly aliases?: Aliases
  /** What the import resolver gives as the sources of each built output. */
  readonly sources?: Aliases
  readonly language?: Omit<ModuleLanguage, "aliases" | "recorder" | "resolve">
  readonly config?: Config
  readonly passOver?: readonly string[]
  readonly frameworks?: readonly FrameworkPlugin[]
  readonly effects?: readonly EffectPlugin[]
  readonly components?: readonly Component[]
  readonly workspacePackages?: readonly WorkspacePackage[]
  /** `null` scans without the cache. */
  readonly cache?: Partial<ExtractionCacheSettings> | null
  readonly pool?: boolean
}

/** What a workspace holds before it changes, what changes in it, and how each scan is run. */
interface Change {
  readonly before?: StubModules
  readonly edits?: StubModules
  /** The packages the `package.json` at the root depends on, before and after. */
  readonly dependencies?: readonly [before: readonly string[], after: readonly string[]]
  readonly was?: ScanOptions
  readonly now?: ScanOptions
  /** The files extracted again for the change, where more than the consumer are. */
  readonly readers?: readonly string[]
}

interface Scanned {
  readonly ir: string
  readonly warnings: readonly string[]
  readonly parsed: readonly string[]
  readonly fromCache: string | undefined
  readonly debugs: readonly string[]
}

async function scanned(options: ScanOptions = {}): Promise<Scanned> {
  const recorder = newRecorder()
  const logger = recordingLogger()
  const aliases = options.aliases ?? ALIASES
  const sources = options.sources ?? {}
  const plugins = () => ({
    languages: [
      moduleLanguage({
        recorder,
        createResolver: () => ({
          resolve: async (specifier) => aliases[specifier] ?? [],
          sourcesOf: async (output) => sources[output] ?? [],
        }),
        ...options.language,
      }),
    ],
    frameworks: [...(options.frameworks ?? [originFramework()])],
    effects: [...(options.effects ?? [valueEffects()])],
    registry: noopRegistry,
  })
  const result = await scanStubs(workspace.root, {
    ...plugins(),
    logger,
    components: [...(options.components ?? COMPONENTS)],
    workspacePackages: [...(options.workspacePackages ?? [BUILT])],
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.passOver === undefined ? {} : { passOver: options.passOver }),
    ...(options.cache === null
      ? {}
      : { cache: { directory: cacheDirectory(), identity: "one", ...options.cache } }),
    ...(options.pool === true ? { parsePool: extractorPool(2, plugins, (fileId) => fileId) } : {}),
  })
  return {
    ir: serializeCanonical(result.ir),
    warnings: logger.warnings,
    parsed: recorder.parsed,
    fromCache: logger.debugs
      .map((logged) => logged.message)
      .find((message) => message.includes("extraction cache")),
    debugs: logger.debugs.map((logged) => logged.message),
  }
}

/** A resolver that says `line` the first time it is asked, as one reading its config lazily does. */
const sayingOnFirstRead =
  (line: string | null, meta?: Record<string, unknown>) =>
  (ctx: ImportResolverContext): ImportResolver => {
    let opened = false
    return {
      resolve: async (specifier) => {
        if (!opened && line !== null) ctx.log.warn(line, meta)
        opened = true
        return ALIASES[specifier] ?? []
      },
    }
  }

/** Reads a call as a write where a name the file imports is known to be another package's. */
const externalEffects = (): EffectPlugin =>
  stubEffectsPlugin("effects-stub", (_call, ctx) =>
    ctx.file.imports.some((edge) => edge.external !== undefined)
      ? { effectId: "db.write", confidence: "high", derivedBy: "stub:external" }
      : null,
  )

const writeDependencies = (names: readonly string[]): Promise<unknown> =>
  workspace.writeSource(
    "package.json",
    JSON.stringify({ dependencies: Object.fromEntries(names.map((name) => [name, "^1.0.0"])) }),
  )

const ALL_FILES = Object.keys(MODULES).sort()

async function entries(): Promise<string[]> {
  const found: string[] = []
  for (const shard of await readdir(cacheDirectory(), { withFileTypes: true })) {
    if (!shard.isDirectory()) continue
    for (const name of await readdir(join(cacheDirectory(), shard.name))) {
      found.push(join(cacheDirectory(), shard.name, name))
    }
  }
  return found
}

async function age(paths: readonly string[], ms: number): Promise<void> {
  const then = new Date(Date.now() - ms)
  for (const path of paths) await utimes(path, then, then)
}

const DAY_MS = 24 * 60 * 60 * 1000

/** The entry with `field` taken out of the extraction it holds. */
function withoutField(entry: Buffer, field: string): Buffer {
  const value: { result: Record<string, unknown> } = JSON.parse(gunzipSync(entry).toString("utf8"))
  const result = Object.fromEntries(Object.entries(value.result).filter(([key]) => key !== field))
  return gzipSync(JSON.stringify({ ...value, result }))
}

const cyclic: Record<string, unknown> = {}
cyclic.self = cyclic

describe("scan — the extraction cache", () => {
  it("takes every file a later scan finds as it was from the cache, and writes what a scan without it writes", async () => {
    await writeModules(workspace, MODULES)
    const cold = await scanned({ cache: null })
    const first = await scanned()
    const second = await scanned()

    expect(first.ir).toBe(cold.ir)
    expect(second.ir).toBe(cold.ir)
    expect(second.warnings).toEqual(cold.warnings)
    expect(second.parsed).toEqual([])
    expect(second.fromCache).toBe(
      `scan: 6 of 6 files came from the extraction cache at ${cacheDirectory()}`,
    )
  })

  it("takes a file whose effects plugin threw from the cache with the failures and warnings it records", async () => {
    await writeModules(workspace, {
      ...MODULES,
      [CONSUMER]: { ...MODULES[CONSUMER], calls: [makeCall({ target: "db.query" })] },
    })
    const throwing = stubEffectsPlugin("effects-throwing", () => {
      throw new Error("no table for this call")
    })
    const options = { effects: [throwing, valueEffects()] }
    const cold = await scanned({ ...options, cache: null })
    await scanned(options)
    const warm = await scanned(options)

    expect(cold.ir).toContain("effectClassifyFailures")
    expect(cold.warnings.some((line) => line.includes("no table for this call"))).toBe(true)
    expect(warm.ir).toBe(cold.ir)
    expect(warm.warnings).toEqual(cold.warnings)
    expect(warm.parsed).toEqual([])
  })

  it.each<[string, Change]>([
    ["its own text", { edits: { [CONSUMER]: { ...MODULES[CONSUMER], exports: ["added"] } } }],
    [
      "the barrel it reads a decorator's origin through",
      { edits: { [BARREL]: { imports: [reexportEdge("@vendor/other", "Decorate")] } } },
    ],
    [
      "where the import resolver maps its specifier",
      { now: { aliases: { "@app/common": [OTHER_BARREL] } } },
    ],
    [
      "whether the language could create its import resolver",
      {
        was: {
          language: {
            createResolver: () => {
              throw new Error("its config is unreadable")
            },
          },
        },
      },
    ],
    [
      "the sources the import resolver gives for a package's built output",
      {
        before: {
          [CONSUMER]: {
            ...MODULES[CONSUMER],
            imports: [...(MODULES[CONSUMER]?.imports ?? []), named("@acme/built", "make")],
            calls: [makeCall({ target: "make" })],
          },
        },
        now: { sources: { [BUILT_OUTPUT]: ["api/index.stub"] } },
      },
    ],
    [
      "what the module declaring a name it calls through holds there",
      {
        before: {
          [CONSUMER]: {
            imports: [named("./api.stub", "api")],
            calls: [makeCall({ target: "api.get", importedReceiver: true })],
          },
          "src/api.stub": {
            imports: [named("@vendor/http", "default as http")],
            values: [{ name: "api", call: "http.create" }],
          },
        },
        edits: {
          "src/api.stub": {
            imports: [named("@vendor/fetch", "default as http")],
            values: [{ name: "api", call: "http.create" }],
          },
        },
      },
    ],
    [
      "which file a relative specifier it writes finds",
      {
        before: {
          [CONSUMER]: { ...MODULES[CONSUMER], imports: [named("./local.stub", "Decorate")] },
        },
        edits: { "src/local.stub": { imports: [reexportEdge("@vendor/other", "Decorate")] } },
      },
    ],
    [
      "which file a relative specifier it writes finds by the module layout of its language",
      {
        before: {
          [CONSUMER]: { ...MODULES[CONSUMER], imports: [named("./local", "Decorate")] },
        },
        edits: { "src/local.stub": { imports: [reexportEdge("@vendor/other", "Decorate")] } },
        was: { language: { moduleLayout: STUB_LAYOUT } },
        now: { language: { moduleLayout: STUB_LAYOUT } },
      },
    ],
    [
      "whether a package.json depends on a package it imports",
      {
        before: {
          [CONSUMER]: { ...MODULES[CONSUMER], calls: [makeCall({ target: "db.insert" })] },
          [BARREL]: { imports: [reexportEdge("@vendor/kit", "Decorate")] },
        },
        dependencies: [["left"], ["left", "@vendor/kit"]],
        was: { effects: [externalEffects()] },
        now: { effects: [externalEffects()] },
      },
    ],
    [
      "a file a framework plugin reads beside it",
      {
        before: { [TABLE]: { exports: ["home"] }, [ROUTED]: { exports: ["routed"] } },
        edits: { [TABLE]: { exports: ["about"] } },
        was: { frameworks: [tableFramework()] },
        now: { frameworks: [tableFramework()] },
        readers: READERS,
      },
    ],
    [
      "whether a file a framework plugin reads beside it is there",
      {
        before: { [ROUTED]: { exports: ["routed"] } },
        edits: { [TABLE]: { exports: ["home"] } },
        was: { frameworks: [tableFramework()] },
        now: { frameworks: [tableFramework()] },
        readers: READERS,
      },
    ],
  ])(
    "extracts a file again where %s changed, and writes what a scan without the cache writes",
    async (_case, change) => {
      const [installed, reinstalled] = change.dependencies ?? []
      await writeModules(workspace, { ...MODULES, ...change.before })
      if (installed !== undefined) await writeDependencies(installed)
      const earlier = await scanned(change.was)
      await writeModules(workspace, change.edits ?? {})
      if (reinstalled !== undefined) await writeDependencies(reinstalled)

      const warm = await scanned(change.now)
      const cold = await scanned({ ...change.now, cache: null })

      expect(warm.ir).toBe(cold.ir)
      expect(warm.ir).not.toBe(earlier.ir)
      for (const reader of change.readers ?? [CONSUMER]) expect(warm.parsed).toContain(reader)
      expect(warm.parsed).not.toContain(UNRELATED)
    },
  )

  it("says on a later scan what extracting each file said, the import resolver's lines with it", async () => {
    await writeModules(workspace, {
      ...MODULES,
      "src/broken.stub": {
        imports: [named("@app/broken", "Decorate")],
        decorators: [decorator({ name: "Decorate" })],
      },
    })
    const createResolver = (ctx: ImportResolverContext): ImportResolver => {
      let opened = false
      return {
        resolve: async (specifier) => {
          if (!opened) ctx.log.warn("the resolver's config names a file that is not there")
          opened = true
          if (specifier === "@app/broken") throw new Error("no mapping")
          return ALIASES[specifier] ?? []
        },
      }
    }
    const cold = await scanned({ cache: null, language: { createResolver } })
    await scanned({ language: { createResolver } })
    const warm = await scanned({ language: { createResolver } })

    expect(cold.warnings).toHaveLength(2)
    expect(warm.warnings).toEqual(cold.warnings)
    expect(warm.parsed).toEqual([])
  })

  it("says what creating the import resolver says in this scan, not what it said when the entries were kept", async () => {
    await writeModules(workspace, MODULES)
    const failing = (message: string): ScanOptions => ({
      language: {
        createResolver: () => {
          throw new Error(message)
        },
      },
    })
    await scanned(failing("its config is unreadable"))

    const warm = await scanned(failing("its config names a file that is not there"))
    const cold = await scanned({
      ...failing("its config names a file that is not there"),
      cache: null,
    })

    expect(warm.ir).toBe(cold.ir)
    expect(warm.warnings).toEqual(cold.warnings)
    expect(warm.warnings).toEqual([
      expect.stringContaining("its config names a file that is not there"),
    ])
  })

  it.each<[string, string | null, string | null, boolean]>([
    ["no longer says a line it said", "a paths key holds more than one *", null, false],
    ["says a line it did not say", null, "a paths key holds more than one *", true],
    ["says another line", "its config is unreadable", "a paths key holds more than one *", true],
  ])(
    "says what the import resolver says in this scan where it %s, every answer it gave holding",
    async (_case, before, now, extractedAgain) => {
      await writeModules(workspace, MODULES)
      await scanned({ language: { createResolver: sayingOnFirstRead(before) } })

      const options: ScanOptions = { language: { createResolver: sayingOnFirstRead(now) } }
      const warm = await scanned(options)
      const cold = await scanned({ ...options, cache: null })

      expect(warm.ir).toBe(cold.ir)
      expect(warm.warnings).toEqual(cold.warnings)
      expect(warm.parsed.length > 0).toBe(extractedAgain)
      expect(warm.parsed).not.toContain(UNRELATED)
    },
  )

  it.each<[string, Record<string, unknown>]>([
    ["a cycle", cyclic],
    ["a BigInt", { size: 1n }],
    ["a property left undefined", { path: undefined }],
  ])(
    "keeps no entry for a file whose extraction said what an entry cannot hold as it was, %s, and scans on",
    async (_case, meta) => {
      await writeModules(workspace, MODULES)
      const options: ScanOptions = {
        language: { createResolver: sayingOnFirstRead("read its config", meta) },
      }
      const cold = await scanned({ ...options, cache: null })
      await scanned(options)
      const again = await scanned(options)

      const unkept = new Set(again.parsed)
      expect(again.ir).toBe(cold.ir)
      expect(unkept.size).toBeGreaterThan(0)
      expect(unkept).not.toContain(UNRELATED)
      expect(again.debugs).toContain(
        `scan: the extraction cache kept no entry for ${unkept.size} of 6 files, as it would not read back as what extracting the file gave; the first is ${again.parsed[0]}`,
      )
    },
  )

  it("passes over what the caller names, and takes every other file from the entries a scan without it kept", async () => {
    await writeModules(workspace, MODULES)
    await scanned()

    const warm = await scanned({ passOver: [UNRELATED] })
    const cold = await scanned({ passOver: [UNRELATED], cache: null })

    expect(warm.parsed).toEqual([])
    expect(warm.ir).toBe(cold.ir)
    expect(cold.parsed).not.toContain(UNRELATED)
    expect(cold.ir).not.toContain(UNRELATED)
  })

  it.each<[string, ScanOptions]>([
    ["the config", { config: { parseTimeoutMs: 60_000 } }],
    ["the Components", { components: COMPONENTS.slice(0, 2) }],
    ["the workspace packages", { workspacePackages: [] }],
    [
      "a plugin's manifest",
      {
        frameworks: [
          { ...originFramework(), manifest: { ...originFramework().manifest, version: "9.9.9" } },
        ],
      },
    ],
  ])("reads no entry where what every file's extraction reads changed: %s", async (_case, now) => {
    await writeModules(workspace, MODULES)
    await scanned()
    const again = await scanned(now)

    expect([...new Set(again.parsed)].sort()).toEqual(ALL_FILES)
  })

  it("reads no entry where a package.json that declared no dependency declares one no framework is", async () => {
    await writeModules(workspace, MODULES)
    await workspace.writeSource("src/package.json", `{ "type": "module" }`)
    await scanned()
    await workspace.writeSource("src/package.json", `{ "dependencies": { "@acme/log": "^1" } }`)
    const again = await scanned()

    expect([...new Set(again.parsed)].sort()).toEqual(ALL_FILES)
  })

  it("keeps and takes nothing while a plugin that reads the workspace by its own means is loaded", async () => {
    await writeModules(workspace, MODULES)
    const reader = stubFrameworkPlugin("framework-reader")
    const frameworks = [
      originFramework(),
      { ...reader, manifest: { ...reader.manifest, capabilities: { readsWorkspace: true } } },
    ]
    await scanned({ frameworks })
    const again = await scanned({ frameworks })

    expect([...new Set(again.parsed)].sort()).toEqual(ALL_FILES)
    expect(again.debugs).toContain(
      "scan: no extraction cache, as plugins that declare capabilities.readsWorkspace are loaded: framework-reader",
    )
    await expect(stat(cacheDirectory())).rejects.toThrow()
  })

  it("takes on a parse pool the files it takes on one thread, and writes the same IR", async () => {
    await writeModules(workspace, MODULES)
    const cold = await scanned({ cache: null })
    await scanned({ pool: true })
    await writeModules(workspace, {
      [BARREL]: { imports: [reexportEdge("@vendor/other", "Decorate")] },
    })
    const coldEdited = await scanned({ cache: null })

    const pooled = await scanned({ pool: true })
    const single = await scanned()

    expect(cold.ir).not.toBe(coldEdited.ir)
    expect([...new Set(pooled.parsed)].sort()).toEqual([BARREL, CONSUMER].sort())
    expect(pooled.ir).toBe(coldEdited.ir)
    expect(single.ir).toBe(coldEdited.ir)
    expect(single.parsed).toEqual([])
    expect(pooled.warnings).toEqual(coldEdited.warnings)
  })

  it.each<[string, ScanOptions]>([
    ["a tree the language could not release", { language: { unreleasable: [CONSUMER] } }],
    ["a parse that threw", { language: { unparsable: CONSUMER } }],
    [
      "a parse that ran past its budget",
      { language: { slow: { path: CONSUMER, ms: 1100 } }, config: { parseTimeoutMs: 1000 } },
    ],
  ])(
    "keeps nothing of a file whose outcome hangs on more than its text: %s",
    async (_case, options) => {
      await writeModules(workspace, MODULES)
      await scanned(options)
      const again = await scanned(options)

      expect(again.parsed).toContain(CONSUMER)
      expect(again.parsed).not.toContain(UNRELATED)
    },
  )

  it("keeps nothing of a file whose framework plugin read a file beside it that did not parse", async () => {
    await writeModules(workspace, { ...MODULES, [TABLE]: { exports: ["home"] } })
    const options: ScanOptions = { frameworks: [tableFramework()], language: { unparsable: TABLE } }
    await scanned(options)
    const again = await scanned(options)

    expect(again.parsed).toContain(CONSUMER)
    expect(again.parsed).not.toContain(UNRELATED)
  })

  it("reads no entry that other code wrote", async () => {
    await writeModules(workspace, MODULES)
    await scanned()
    const other = await scanned({ cache: { identity: "two" } })

    expect([...new Set(other.parsed)].sort()).toEqual(Object.keys(MODULES).sort())
  })

  it.each<[string, (entry: Buffer) => Buffer]>([
    ["text that does not decompress", () => Buffer.from("{")],
    ["an extraction without a field", (entry) => withoutField(entry, "dynamicCallSites")],
  ])(
    "extracts again a file whose entry does not read as one, %s, and keeps it again",
    async (_case, tear) => {
      await writeModules(workspace, MODULES)
      const cold = await scanned({ cache: null })
      await scanned()
      for (const entry of await entries()) await writeFile(entry, tear(await readFile(entry)))

      const torn = await scanned()
      const mended = await scanned()

      expect(torn.ir).toBe(cold.ir)
      expect(torn.parsed).toContain(UNRELATED)
      expect(mended.parsed).toEqual([])
    },
  )

  it("warns once and scans on where the cache cannot be written", async () => {
    await writeModules(workspace, MODULES)
    await writeFile(cacheDirectory(), "")
    const cold = await scanned({ cache: null })
    const blocked = await scanned()

    expect(blocked.ir).toBe(cold.ir)
    expect(blocked.warnings).toEqual([
      expect.stringContaining(`The extraction cache at ${cacheDirectory()} could not be written`),
    ])
  })

  it("leaves itself out of git", async () => {
    await writeModules(workspace, MODULES)
    await scanned()

    expect(await readFile(join(cacheDirectory(), ".gitignore"), "utf8")).toBe("*\n")
  })
})

describe("pruneExtractionCache", () => {
  it("removes the entries no scan wrote or took for longer than it keeps them", async () => {
    await writeModules(workspace, MODULES)
    await scanned()
    const [old, ...recent] = await entries()
    if (old === undefined) throw new Error("the scan kept no entry")
    await age([old], 8 * DAY_MS)

    expect(await pruneExtractionCache(cacheDirectory())).toBe(1)
    expect((await entries()).sort()).toEqual(recent.sort())
  })

  it("keeps an entry a scan took", async () => {
    await writeModules(workspace, MODULES)
    await scanned()
    await age(await entries(), 8 * DAY_MS)
    await scanned()

    expect(await pruneExtractionCache(cacheDirectory())).toBe(0)
  })

  it("prunes once in the interval it is given", async () => {
    await writeModules(workspace, MODULES)
    await scanned()
    expect(await pruneExtractionCache(cacheDirectory())).toBe(0)
    await age(await entries(), 8 * DAY_MS)

    expect(await pruneExtractionCache(cacheDirectory())).toBe(0)
    expect(await pruneExtractionCache(cacheDirectory(), { now: Date.now() + 2 * DAY_MS })).toBe(6)
  })

  it("removes what it can where one entry cannot be removed, and waits its interval again", async () => {
    await writeModules(workspace, MODULES)
    await scanned()
    const [old, ...recent] = await entries()
    if (old === undefined) throw new Error("the scan kept no entry")
    const stray = join(dirname(old), "stray")
    await mkdir(stray)
    await age([old, stray], 8 * DAY_MS)

    expect(await pruneExtractionCache(cacheDirectory())).toBe(1)
    expect((await entries()).sort()).toEqual([...recent, stray].sort())
    expect(await pruneExtractionCache(cacheDirectory(), { now: Date.now() + DAY_MS / 2 })).toBe(0)
  })

  it("prunes nothing where there is no cache", async () => {
    expect(await pruneExtractionCache(cacheDirectory())).toBe(0)
    await expect(stat(cacheDirectory())).rejects.toThrow()
  })
})
