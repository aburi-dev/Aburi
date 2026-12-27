import { makeCall, noopRegistry, recordingLogger, spend } from "@aburi/test-support"
import { type EffectPlugin, PLUGIN_INPUT_ERROR_CODES } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { EFFECT_PLUGIN_CALL_METHODS, type EffectPluginCallMethod, type ScanInput } from "../../src"
import {
  extractorPool,
  fileCandidate,
  oneSymbolPerFile,
  scanStubs,
  stubCandidate,
  stubEffectsPlugin,
  useStubWorkspace,
} from "../fixtures/plugins"

const workspace = useStubWorkspace("classify-throw")

/** Every file's one Symbol calls `db.query` on line 1 and `cache.get` on line 2, and reads `env.PORT`. */
const language = oneSymbolPerFile({
  walkBody: () => ({
    rules: [],
    calls: [makeCall({ target: "db.query", line: 1 }), makeCall({ target: "cache.get", line: 2 })],
    accesses: [{ target: "env.PORT", line: 3, access: "read" }],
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

/** A plugin that answers `answer`, which no type admits, for `db.query` in `bad.stub`. */
function answeringOnBad(name: string, answer: unknown): EffectPlugin {
  return stubEffectsPlugin(name, (call, ctx) =>
    call.target === "db.query" && ctx.file.path === "bad.stub"
      ? (answer as ReturnType<EffectPlugin["classify"]>)
      : null,
  )
}

const BAD_CALL = {
  plugin: "effects-buggy",
  symbolId: "stub:bad.stub#bad_stub",
  target: "db.query",
  line: 1,
}

/** `language`, with a second Symbol in `bad.stub` whose body the plugin throws on. */
const throwingAfterBadCall = oneSymbolPerFile({
  extractSymbols: (_tree, ctx) =>
    ctx.file.path === "bad.stub"
      ? [fileCandidate(ctx.file.path), stubCandidate("second", { file: ctx.file.path })]
      : [fileCandidate(ctx.file.path)],
  walkBody: (candidate, ctx) => {
    if (candidate.name === "second") throw new Error("walkBody blew up")
    return language.walkBody(candidate, ctx)
  },
})

/** On the calls `language` makes in `bad.stub`, throws on the first and overruns 10 ms on the second. */
const refusingBadCall = stubEffectsPlugin("effects-buggy", (call, ctx) => {
  if (ctx.file.path !== "bad.stub") return null
  if (call.target === "db.query") throw new Error("buggy refused")
  spend(30)
  return null
})

const READ_AS_NULL = "Read as the plugin's null; the next plugin is asked."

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
    [
      "an Error whose code and message throw when read",
      Object.defineProperties(new Error(), {
        code: {
          get: () => {
            throw new Error("no code")
          },
        },
        message: {
          get: () => {
            throw new Error("no message")
          },
        },
      }),
      "a thrown object that threw again when read",
    ],
  ])("reads %s thrown as the plugin's null, keeping every file", async (_case, thrown, message) => {
    const buggy = throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
      throw thrown
    })
    const { result } = await scanned([buggy])
    const { result: answered } = await scanned([answeringNull("effects-buggy")])

    const { effectClassifyFailures, ...stats } = result.ir.stats
    expect({ ...result.ir, stats }).toEqual(answered.ir)
    expect(effectClassifyFailures).toEqual([BAD_CALL])
    expect(result.ir.symbols.map((symbol) => symbol.source.file)).toEqual([
      "a.stub",
      "bad.stub",
      "c.stub",
    ])
    expect(result.extractionFailures).toEqual([])
    expect(result.classifyFailures).toEqual([
      { ...BAD_CALL, method: "classify", file: "bad.stub", cause: "threw", message },
    ])
  })

  it.each<[string, unknown, string]>([
    ["undefined, a `return null` left out", undefined, "undefined"],
    ["a number", 0, "a number"],
    ["a string", "db.read", "a string"],
    ["a list", [], "a list"],
  ])("reads an answer of %s as the plugin's null, as a throw is", async (_case, answer, said) => {
    const { result, warnings } = await scanned([answeringOnBad("effects-buggy", answer)])
    const { result: answered } = await scanned([answeringNull("effects-buggy")])

    const { effectClassifyFailures, ...stats } = result.ir.stats
    expect({ ...result.ir, stats }).toEqual(answered.ir)
    expect(effectClassifyFailures).toEqual([BAD_CALL])
    const message = `classify() answered ${said}, not an EffectClassification, an EffectDecline or null`
    expect(result.classifyFailures).toEqual([
      { ...BAD_CALL, method: "classify", file: "bad.stub", cause: "answered", message },
    ])
    expect(warnings).toEqual([
      `Plugin effects-buggy classifying db.query at bad.stub:1: ${message}. ${READ_AS_NULL}`,
    ])
  })

  it("asks the next plugin, which classifies the call", async () => {
    const buggy = throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
      throw new Error("buggy refused")
    })
    const { result, warnings } = await scanned([buggy, dbReads])
    const { result: answered } = await scanned([answeringNull("effects-buggy"), dbReads])

    const { effectClassifyFailures, ...stats } = result.ir.stats
    expect({ ...result.ir, stats }).toEqual(answered.ir)
    expect(effectClassifyFailures).toEqual([BAD_CALL])
    expect(result.ir.symbols.find((s) => s.source.file === "bad.stub")?.effects).toEqual([
      expect.objectContaining({ id: "db.read", target: "db.query", plugin: "effects-db" }),
    ])
    expect(result.classifyFailures.map((failure) => failure.file)).toEqual(["bad.stub"])
    expect(warnings).toEqual([
      `Plugin effects-buggy threw classifying db.query at bad.stub:1: buggy refused. ${READ_AS_NULL}`,
    ])
  })

  it("says a dropsCall that throws apart from classify's, and leaves it out of the IR stat", async () => {
    const buggy: EffectPlugin = {
      ...throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
        throw new Error("buggy refused")
      }),
      dropsCall: (call, ctx) => {
        if (call.target === "cache.get" && ctx.file.path !== "c.stub") throw new Error("no logger")
        return false
      },
    }
    const { result, warnings } = await scanned([buggy])

    expect(result.ir.stats.effectClassifyFailures).toEqual([BAD_CALL])
    expect(result.classifyFailures.map((f) => `${f.method} ${f.file}:${f.line}`)).toEqual([
      "dropsCall a.stub:2",
      "classify bad.stub:1",
      "dropsCall bad.stub:2",
    ])
    expect(warnings).toEqual([
      "Plugin effects-buggy threw deciding whether to drop cache.get at a.stub:2: no logger. Read as false; the next plugin is asked.",
      `Plugin effects-buggy threw classifying db.query at bad.stub:1: buggy refused. ${READ_AS_NULL}`,
      "Plugin effects-buggy threw, or answered no boolean, deciding whether to drop 2 calls over this run.",
    ])
  })

  it.each<[string, () => unknown, string, string, string]>([
    [
      "throw",
      () => {
        throw new Error("no such name")
      },
      "threw",
      "no such name",
      "threw classifying a read or a write of",
    ],
    [
      "answer of undefined",
      () => undefined,
      "answered",
      "classifyAccess() answered undefined, not an AccessClassification or null",
      "classifying a read or a write of",
    ],
  ])("reads an access classifier's %s as its null, and asks the next plugin", async (...row) => {
    const [, act, cause, message, said] = row
    const buggy: EffectPlugin = {
      ...answeringNull("effects-buggy"),
      classifyAccess: () => act() as null,
    }
    const envReads: EffectPlugin = {
      ...answeringNull("effects-env"),
      classifyAccess: () => ({ effectId: "env.read", confidence: "high", derivedBy: "env" }),
    }
    const { result, warnings } = await scanned([buggy, envReads])

    expect(result.ir.symbols.flatMap((s) => s.effects.map((e) => e.plugin))).toEqual([
      "effects-env",
      "effects-env",
      "effects-env",
    ])
    const failed = { ...BAD_CALL, target: "env.PORT", line: 3 }
    expect(result.classifyFailures[1]).toEqual({
      ...failed,
      method: "classifyAccess",
      file: "bad.stub",
      cause,
      message,
    })
    expect(result.ir.stats.effectClassifyFailures?.[1]).toEqual(failed)
    expect(warnings).toEqual([
      `Plugin effects-buggy ${said} env.PORT at a.stub:3: ${message}. ${READ_AS_NULL}`,
      "Plugin effects-buggy threw, or answered no object, classifying a read or a write of 3 members over this run.",
    ])
  })

  it("records each plugin that throws on one call, before the plugin that classifies it", async () => {
    const throwing = (name: string) =>
      throwingOn(name, "db.query", ["bad.stub"], () => {
        throw new Error(`${name} refused`)
      })
    const { result, warnings } = await scanned([
      throwing("effects-buggy"),
      throwing("effects-flaky"),
      dbReads,
    ])

    expect(result.ir.stats.effectClassifyFailures).toEqual([
      BAD_CALL,
      { ...BAD_CALL, plugin: "effects-flaky" },
    ])
    expect(result.classifyFailures.map((f) => `${f.plugin} ${f.file}:${f.line}`)).toEqual([
      "effects-buggy bad.stub:1",
      "effects-flaky bad.stub:1",
    ])
    expect(warnings).toEqual([
      `Plugin effects-buggy threw classifying db.query at bad.stub:1: effects-buggy refused. ${READ_AS_NULL}`,
      `Plugin effects-flaky threw classifying db.query at bad.stub:1: effects-flaky refused. ${READ_AS_NULL}`,
    ])
  })

  it("keeps the throws of a file withdrawn for another fault, as it keeps its overruns", async () => {
    const buggy = throwingOn("effects-buggy", "db.query", ["bad.stub"], () => {
      throw new Error("buggy refused")
    })
    const { result } = await scanned([buggy], {
      languages: [
        oneSymbolPerFile({
          extractSymbols: (_tree, ctx) =>
            ctx.file.path === "bad.stub"
              ? [fileCandidate(ctx.file.path), fileCandidate(ctx.file.path)]
              : [fileCandidate(ctx.file.path)],
          walkBody: () => ({ rules: [], calls: [makeCall({ target: "db.query", line: 1 })] }),
        }),
      ],
    })

    expect(result.extractionFailures.map(({ file, code }) => ({ file, code }))).toEqual([
      { file: "bad.stub", code: "duplicate-symbol-id" },
    ])
    expect(result.classifyFailures.map((f) => `${f.file}:${f.line}`)).toEqual([
      "bad.stub:1",
      "bad.stub:1",
    ])
    expect(result.ir.stats.effectClassifyFailures).toEqual([BAD_CALL, BAD_CALL])
  })

  it.each([
    ["the scan's own thread", {}],
    [
      "a pool",
      {
        parsePool: extractorPool(
          2,
          () => ({
            languages: [throwingAfterBadCall],
            frameworks: [],
            effects: [refusingBadCall],
            registry: noopRegistry,
          }),
          (fileId) => fileId,
        ),
      },
    ],
  ])(
    "keeps the throws and the overruns of a file that a later plugin call threw on, on %s",
    async (_case, overrides) => {
      const { result, warnings } = await scanned([refusingBadCall], {
        languages: [throwingAfterBadCall],
        config: { classifyTimeoutMs: 10 },
        ...overrides,
      })

      expect(result.extractionFailures).toEqual([{ file: "bad.stub", message: "walkBody blew up" }])
      expect(result.classifyFailures.map((f) => `${f.file}:${f.line} ${f.message}`)).toEqual([
        "bad.stub:1 buggy refused",
      ])
      expect(result.ir.stats.effectClassifyFailures).toEqual([BAD_CALL])
      expect(result.timeoutEvents.map((e) => `${e.file}:${e.line} ${e.target}`)).toContain(
        "bad.stub:2 cache.get",
      )
      expect(result.ir.stats.effectClassifyTimeouts).toContainEqual({
        plugin: BAD_CALL.plugin,
        symbolId: BAD_CALL.symbolId,
        timeoutMs: 10,
      })
      expect(warnings).toContain("Skipped bad.stub: extraction threw — walkBody blew up")
      expect(warnings).toContain(
        `Plugin effects-buggy threw classifying db.query at bad.stub:1: buggy refused. ${READ_AS_NULL}`,
      )
    },
  )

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
        `Plugin effects-buggy threw classifying db.query at bad.stub:1: buggy refused. ${READ_AS_NULL}`,
        `Plugin effects-flaky threw classifying cache.get at c.stub:2: flaky refused. ${READ_AS_NULL}`,
        "Plugin effects-buggy threw, or answered no object, classifying 2 calls over this run.",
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

  it.each(
    EFFECT_PLUGIN_CALL_METHODS.flatMap((method) =>
      PLUGIN_INPUT_ERROR_CODES.map((code) => [method, code] as const),
    ),
  )(
    "withdraws the file for a %s throw carrying the input guard's code %s",
    async (method, code) => {
      const guarded = throwingFrom(method, "effects-guarded", () => {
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

  it.each(
    EFFECT_PLUGIN_CALL_METHODS.flatMap((method) =>
      [
        "scan-plugin-misconfigured",
        "invalid-language-id",
        "vocab-undeclared",
        "plugin-init-failed",
      ].map((code) => [method, code] as const),
    ),
  )("ends the run for a %s throw carrying the plugin-set fault %s", async (method, code) => {
    const misconfigured = throwingFrom(method, "effects-misconfigured", () => {
      throw Object.assign(new Error("effects-misconfigured cannot run"), { code })
    })

    await expect(scanned([misconfigured])).rejects.toThrow("effects-misconfigured cannot run")
  })
})

/** A plugin whose `method` does `act` in `bad.stub`, for `db.query` where it is asked of a call, and answers no drop or `null` elsewhere. */
function throwingFrom(
  method: EffectPluginCallMethod,
  name: string,
  act: () => never,
): EffectPlugin {
  if (method === "classify") return throwingOn(name, "db.query", ["bad.stub"], act)
  if (method === "classifyAccess") {
    return {
      ...answeringNull(name),
      classifyAccess: (_access, ctx) => (ctx.file.path === "bad.stub" ? act() : null),
    }
  }
  return {
    ...answeringNull(name),
    dropsCall: (call, ctx) =>
      call.target === "db.query" && ctx.file.path === "bad.stub" ? act() : false,
  }
}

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
