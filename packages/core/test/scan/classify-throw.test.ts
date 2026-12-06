import { makeCall, noopRegistry, recordingLogger } from "@aburi/test-support"
import { type EffectPlugin, PLUGIN_INPUT_ERROR_CODES } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { ScanInput } from "../../src"
import {
  extractorPool,
  oneSymbolPerFile,
  scanStubs,
  stubEffectsPlugin,
  useStubWorkspace,
} from "../fixtures/plugins"

const workspace = useStubWorkspace("classify-throw")

/** Every file's one Symbol calls `db.query` on line 1 and `cache.get` on line 2. */
const language = oneSymbolPerFile({
  walkBody: () => ({
    rules: [],
    calls: [makeCall({ target: "db.query", line: 1 }), makeCall({ target: "cache.get", line: 2 })],
  }),
})

/** A plugin that does `act` for `target` in each of `files`, and answers `null` everywhere else. */
function throwingOn(
  name: string,
  target: string,
  files: readonly string[],
  act: () => never,
): EffectPlugin {
  return stubEffectsPlugin(name, (call, ctx) =>
    call.target === target && files.includes(ctx.file.path) ? act() : null,
  )
}

/** A plugin that answers `null` wherever `throwingOn` would throw. */
function answeringNull(name: string): EffectPlugin {
  return stubEffectsPlugin(name, () => null)
}

const dbReads = stubEffectsPlugin("effects-db", (call) =>
  call.target === "db.query"
    ? { effectId: "db.read", confidence: "high", derivedBy: "effects-plugin:db:query" }
    : null,
)

async function scanned(effects: readonly EffectPlugin[], overrides: Partial<ScanInput> = {}) {
  const logger = recordingLogger()
  const result = await scanStubs(workspace.root, {
    languages: [language],
    effects,
    logger,
    ...overrides,
  })
  return { result, warnings: logger.warnings }
}

describe("scan — an effect classifier that throws", () => {
  it.each<[string, unknown, string]>([
    ["an Error", new Error("buggy refused"), "buggy refused"],
    [
      "an Error whose code is neither an input nor a plugin-set fault",
      Object.assign(new TypeError("cannot read 'segments'"), { code: "ERR_INVALID_ARG_TYPE" }),
      "cannot read 'segments'",
    ],
    ["a string", "buggy refused", "buggy refused"],
    ["null", null, "null"],
  ])("reads %s thrown as the plugin's null, keeping every file", async (_case, thrown, message) => {
    const buggy = throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
      throw thrown
    })
    const { result } = await scanned([buggy])
    const { result: answered } = await scanned([answeringNull("effects-buggy")])

    expect(result.ir).toEqual(answered.ir)
    expect(result.ir.symbols.map((symbol) => symbol.source.file)).toEqual([
      "a.stub",
      "bad.stub",
      "c.stub",
    ])
    expect(result.extractionFailures).toEqual([])
    expect(result.classifyFailures).toEqual([
      {
        plugin: "effects-buggy",
        file: "bad.stub",
        symbolId: "stub:bad.stub#bad_stub",
        target: "db.query",
        line: 1,
        message,
      },
    ])
  })

  it("asks the next plugin, which classifies the call", async () => {
    const buggy = throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
      throw new Error("buggy refused")
    })
    const { result } = await scanned([buggy, dbReads])
    const { result: answered } = await scanned([answeringNull("effects-buggy"), dbReads])

    expect(result.ir).toEqual(answered.ir)
    expect(result.ir.symbols.find((s) => s.source.file === "bad.stub")?.effects).toEqual([
      expect.objectContaining({ id: "db.read", target: "db.query", plugin: "effects-db" }),
    ])
    expect(result.classifyFailures.map((failure) => failure.file)).toEqual(["bad.stub"])
  })

  it.each([
    ["on the scan's own thread", {}],
    [
      "on a pool whose extractors take turns",
      {
        parsePool: extractorPool(
          2,
          () => ({
            languages: [language],
            frameworks: [],
            effects: plugins(),
            registry: noopRegistry,
          }),
          (fileId) => fileId,
        ),
      },
    ],
  ])(
    "says each plugin's first throw in file order, and counts a plugin's throws at the end, %s",
    async (_case, overrides) => {
      const { result, warnings } = await scanned(plugins(), overrides)

      expect(warnings).toEqual([
        "Plugin effects-buggy threw classifying db.query at bad.stub:1: buggy refused. The call is left unclassified, as if the plugin had returned null.",
        "Plugin effects-flaky threw classifying cache.get at c.stub:2: flaky refused. The call is left unclassified, as if the plugin had returned null.",
        "Plugin effects-buggy threw classifying 2 calls over this run.",
      ])
      expect(
        result.classifyFailures.map((f) => `${f.plugin} ${f.file}:${f.line} ${f.target}`),
      ).toEqual([
        "effects-buggy bad.stub:1 db.query",
        "effects-buggy c.stub:1 db.query",
        "effects-flaky c.stub:2 cache.get",
      ])
    },
  )

  it.each(PLUGIN_INPUT_ERROR_CODES)(
    "withdraws the file for a throw carrying the input guard's code %s",
    async (code) => {
      const guarded = throwingOn("effects-guarded", "db.query", ["bad.stub"], () => {
        throw Object.assign(new Error("effects-guarded (bad.stub): malformed"), { code })
      })
      const { result } = await scanned([guarded])

      expect(result.ir.symbols.map((symbol) => symbol.source.file)).toEqual(["a.stub", "c.stub"])
      expect(result.extractionFailures).toEqual([
        { file: "bad.stub", message: "effects-guarded (bad.stub): malformed", code },
      ])
      expect(result.classifyFailures).toEqual([])
    },
  )

  it.each(["scan-plugin-misconfigured", "vocab-undeclared"])(
    "ends the run for a throw carrying the plugin-set fault %s",
    async (code) => {
      const misconfigured = throwingOn("effects-misconfigured", "db.query", ["bad.stub"], () => {
        throw Object.assign(new Error("effects-misconfigured cannot run"), { code })
      })

      await expect(scanned([misconfigured])).rejects.toThrow("effects-misconfigured cannot run")
    },
  )
})

/** `effects-buggy` throws on `db.query` in two files, and `effects-flaky` on `cache.get` in one. */
function plugins(): EffectPlugin[] {
  return [
    throwingOn("effects-buggy", "db.query", ["bad.stub", "c.stub"], () => {
      throw new Error("buggy refused")
    }),
    throwingOn("effects-flaky", "cache.get", ["c.stub"], () => {
      throw new Error("flaky refused")
    }),
  ]
}
