import { errorFrom, importEdge, makeCall, spend } from "@aburi/test-support"
import type {
  AccessCandidate,
  CallCandidate,
  ClassifyContext,
  Config,
  Decorator,
  EffectClassification,
  EffectDecline,
  EffectPlugin,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeCallSiteKey, makeSymbolCallKey } from "../../src/call-site"
import { CoreError } from "../../src/errors"
import {
  extractOneSymbol,
  stubCandidate,
  stubEffectsPlugin,
  stubFrameworkPlugin,
} from "../fixtures/plugins"

const envReads: EffectPlugin = {
  ...stubEffectsPlugin("effects-env", () => null),
  classifyAccess: ({ target, access }) => {
    const [head, name] = target.split(".")
    if (head !== "env" || name === undefined) return null
    return {
      effectId: access === "read" ? "env.read" : "state.mutate",
      confidence: "high",
      derivedBy: `effects-env:${name}`,
      target: `env.${name}`,
    }
  },
}

function bodyCalling(...calls: CallCandidate[]) {
  return { rules: [], calls }
}

const QUALIFIED_POST: Decorator = {
  name: "Post",
  qualifier: "tsed",
  raw: "@tsed.Post()",
  arguments: [],
  boundary: false,
  line: 1,
}

describe("runFilePipeline — what a body reads and writes without a call", () => {
  it("is an effect the plugin names and spells, after the calls of its line", async () => {
    const { symbols } = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-db", () => ({
          effectId: "db.read",
          confidence: "high",
          derivedBy: "effects-db",
        })),
        envReads,
      ],
      body: {
        ...bodyCalling(makeCall({ target: "db.find", line: 2 })),
        accesses: [
          { target: "env.CAFE\u0301.length", line: 2, access: "read" },
          { target: "env.HOST", line: 1, access: "write" },
        ],
      },
    })

    expect(symbols[0]?.effects.map((e) => [e.line, e.id, e.target, e.derivedBy])).toEqual([
      [1, "state.mutate", "env.HOST", "effects-env:HOST"],
      [2, "db.read", "db.find", "effects-db"],
      [2, "env.read", "env.CAF\u00c9", "effects-env:CAF\u00c9"],
    ])
  })

  it("asks for what the plugin says it does", async () => {
    const answering = (clauses: readonly string[]) =>
      extractOneSymbol({
        effects: [
          {
            ...stubEffectsPlugin("effects-env", () => null),
            classifyAccess: () => ({
              effectId: "env.write",
              confidence: "high",
              derivedBy: "effects-env",
              clauses,
            }),
          },
        ],
        body: { ...bodyCalling(), accesses: [{ target: "env.HOST", line: 1, access: "write" }] },
      })

    const { symbols } = await answering(["write", "cafe\u0301"])
    expect(symbols[0]?.effects.map(({ clauses }) => clauses)).toEqual([["caf\u00e9", "write"]])

    const refused = await answering([""])
    expect(refused.symbols[0]?.effects).toHaveLength(1)
    expect(refused.symbols[0]?.effects[0]).not.toHaveProperty("clauses")
  })

  it("is left out where the config suppresses it, unless it keeps it", async () => {
    const suppress = ["env.SECRET"]
    const read = async (config: Config) => {
      const accesses: AccessCandidate[] = [
        { target: "env.SECRET.length", line: 1, access: "read" },
        { target: "env.SECRETS", line: 1, access: "read" },
      ]
      const body = { ...bodyCalling(), accesses }
      const { symbols } = await extractOneSymbol({ effects: [envReads], body, config })
      return symbols[0]?.effects.map((effect) => effect.target)
    }

    expect(await read({ suppress })).toEqual(["env.SECRETS"])
    expect(await read({ suppress, keep: suppress })).toEqual(["env.SECRET", "env.SECRETS"])
  })

  it("is nowhere in the Symbol where no plugin claims it", async () => {
    const accesses: AccessCandidate[] = [{ target: "window.innerWidth", line: 1, access: "read" }]
    const extractWith = (effects: EffectPlugin[], read: AccessCandidate[]) =>
      extractOneSymbol({ effects, body: { ...bodyCalling(), accesses: read } })

    const nothingRead = await extractWith([envReads], [])
    expect((await extractWith([envReads], accesses)).symbols).toEqual(nothingRead.symbols)
    expect(
      (await extractWith([stubEffectsPlugin("effects-calls", () => null)], accesses)).symbols,
    ).toEqual(nothingRead.symbols)
  })
})

describe("runFilePipeline — effect classification", () => {
  it("records the first effect plugin's classification and asks no later one", async () => {
    const asked: string[] = []
    const first = stubEffectsPlugin("effects-first", (call) => ({
      effectId: "db.read",
      confidence: "medium",
      derivedBy: `effects-first:${call.target}`,
    }))
    const second = stubEffectsPlugin("effects-second", (call) => {
      asked.push(call.target)
      return null
    })

    const { symbols } = await extractOneSymbol({
      effects: [first, second],
      body: bodyCalling(makeCall({ target: "prisma.user.findMany", line: 4 })),
    })

    expect(symbols[0]?.effects).toEqual([
      {
        id: "db.read",
        target: "prisma.user.findMany",
        line: 4,
        plugin: "effects-first",
        confidence: "medium",
        derivedBy: "effects-first:prisma.user.findMany",
      },
    ])
    expect(symbols[0]?.calls).toEqual([])
    expect(asked).toEqual([])
  })

  it("falls through an effect plugin that classifies nothing to the next", async () => {
    const { symbols } = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-first", () => null),
        stubEffectsPlugin("effects-second", () => ({
          effectId: "db.write",
          confidence: "high",
          derivedBy: "effects-second:hit",
        })),
      ],
      body: bodyCalling(makeCall({ target: "something.update" })),
    })

    expect(symbols[0]?.effects.map((e) => [e.plugin, e.id])).toEqual([
      ["effects-second", "db.write"],
    ])
  })

  it("leaves a call nobody classified in calls[], unresolved", async () => {
    const { symbols } = await extractOneSymbol({
      effects: [stubEffectsPlugin("effects-none", () => null)],
      body: bodyCalling(makeCall({ target: "helper.doWork" })),
    })
    expect(symbols[0]?.calls).toEqual([{ target: "helper.doWork", line: 1, resolved: null }])
  })

  describe("a call made on a choice", () => {
    const onChoice = makeCall({
      target: "<computed>.find",
      dynamicReceiver: true,
      literalArgs: ["a"],
      choices: [
        { target: "cache.find", localHead: true },
        { target: "store.db.find", receiverRootType: "Store" },
      ],
    })
    const reading = (
      name: string,
      takes: (call: CallCandidate) => boolean,
      asked: unknown[] = [],
    ) =>
      stubEffectsPlugin(name, (call) => {
        const { target, dynamicReceiver, localHead, receiverRootType, literalArgs } = call
        asked.push({ target, dynamicReceiver, localHead, receiverRootType, literalArgs })
        return takes(call)
          ? { effectId: "db.read", confidence: "high", derivedBy: `${name}:${target}` }
          : null
      })

    it("is asked about on each side in turn, then as it is written", async () => {
      const asked: unknown[] = []
      const effects = [reading("effects-none", () => false, asked)]
      const { symbols } = await extractOneSymbol({ effects, body: bodyCalling(onChoice) })

      const literalArgs = ["a"]
      expect(asked).toEqual([
        { target: "cache.find", localHead: true, literalArgs },
        { target: "store.db.find", receiverRootType: "Store", literalArgs },
        { target: "<computed>.find", dynamicReceiver: true, literalArgs },
      ])
      expect(symbols[0]?.effects).toEqual([])
      expect(symbols[0]?.calls).toEqual([{ target: "<computed>.find", line: 1, resolved: null }])
    })

    it("is an effect of the first side one takes, under the target the source writes", async () => {
      const effects = [
        reading("effects-store", ({ receiverRootType }) => receiverRootType === "Store"),
        reading("effects-any", ({ target }) => target === "<computed>.find"),
      ]
      const { symbols } = await extractOneSymbol({ effects, body: bodyCalling(onChoice) })

      expect(symbols[0]?.effects.map(({ target, derivedBy }) => [target, derivedBy])).toEqual([
        ["<computed>.find", "effects-store:store.db.find"],
      ])
      expect(symbols[0]?.calls).toEqual([])
    })

    it("is asked about on no side the config suppresses", async () => {
      const effects = [reading("effects-any", () => true)]
      const config: Config = { suppress: ["cache.find"] }
      const { symbols } = await extractOneSymbol({ effects, body: bodyCalling(onChoice), config })

      expect(symbols[0]?.effects.map(({ derivedBy }) => derivedBy)).toEqual([
        "effects-any:store.db.find",
      ])
    })

    it("is declined once by a plugin that declines it on every side", async () => {
      const effects = [stubEffectsPlugin("effects-shy", () => ({ declined: "unread" }))]
      const { declinedCalls } = await extractOneSymbol({ effects, body: bodyCalling(onChoice) })

      expect(declinedCalls.map(({ target, reason }) => [target, reason])).toEqual([
        ["<computed>.find", "unread"],
      ])
    })

    it.each<[string, unknown]>([
      ["no list", { target: "a.find" }],
      ["sides that are none", [null, { receiverType: "Store" }]],
    ])("is asked about as it is written where a plugin wrote %s", async (_label, choices) => {
      const asked: unknown[] = []
      const written = { ...onChoice, choices } as CallCandidate
      await extractOneSymbol({
        effects: [reading("effects-none", () => false, asked)],
        body: bodyCalling(written),
      })

      expect(asked).toHaveLength(1)
    })
  })

  it("drops a Category C call before any effect plugin sees it", async () => {
    const asked: string[] = []
    const { symbols } = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-watch", (call) => {
          asked.push(call.target)
          return null
        }),
      ],
      body: bodyCalling(makeCall({ target: "console.log" }), makeCall({ target: "helper.doWork" })),
    })

    expect(asked).toEqual(["helper.doWork"])
    expect(symbols[0]?.calls.map((c) => c.target)).toEqual(["helper.doWork"])
  })

  it("keeps a call config.keep names, whichever prefix would drop it", async () => {
    const { symbols } = await extractOneSymbol({
      config: { suppress: ["metrics"], keep: ["metrics.audit", "console.error"] },
      body: bodyCalling(
        makeCall({ target: "metrics.audit", line: 1 }),
        makeCall({ target: "metrics.count", line: 2 }),
        makeCall({ target: "console.error", line: 3 }),
        makeCall({ target: "console.log", line: 4 }),
      ),
    })

    expect(symbols[0]?.calls.map((c) => c.target)).toEqual(["metrics.audit", "console.error"])
  })

  it("keys only an unclassified call whose receiver is an expression as a dynamic call site", async () => {
    const result = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-db", (call) =>
          call.target === "db().save"
            ? { effectId: "db.write", confidence: "high", derivedBy: "effects-db:hit" }
            : null,
        ),
      ],
      body: bodyCalling(
        makeCall({ target: "make().run", line: 3, dynamicReceiver: true }),
        makeCall({ target: "db().save", line: 4, dynamicReceiver: true }),
        makeCall({ target: "helper.run", line: 5 }),
      ),
    })

    expect(result.dynamicCallSites).toEqual([makeCallSiteKey("test.stub", 3, "make().run")])
  })

  describe("a call a plugin declines", () => {
    const declining = stubEffectsPlugin("effects-wary", (call) =>
      call.target.endsWith(".query") ? { declined: "effects-wary:ambiguous-query" } : null,
    )
    const CLASSIFIED: EffectClassification = {
      effectId: "network.rpc",
      confidence: "high",
      derivedBy: "effects-sure:rpc",
    }

    it("stays in calls[], recorded with the plugin's reason, and later plugins are still asked", async () => {
      const asked: string[] = []
      const result = await extractOneSymbol({
        effects: [
          declining,
          stubEffectsPlugin("effects-next", (call) => {
            asked.push(call.target)
            return null
          }),
        ],
        body: bodyCalling(
          makeCall({ target: "client.user.query", line: 3 }),
          makeCall({ target: "helper.run", line: 4 }),
        ),
      })

      expect(result.symbols[0]?.calls.map((call) => call.target)).toEqual([
        "client.user.query",
        "helper.run",
      ])
      expect(result.declinedCalls).toEqual([
        {
          plugin: "effects-wary",
          symbolId: "stub:test.stub#Fn",
          target: "client.user.query",
          line: 3,
          reason: "effects-wary:ambiguous-query",
        },
      ])
      expect(asked).toEqual(["client.user.query", "helper.run"])
    })

    it("is not recorded once a later plugin classifies it", async () => {
      const result = await extractOneSymbol({
        effects: [declining, stubEffectsPlugin("effects-sure", () => CLASSIFIED)],
        body: bodyCalling(makeCall({ target: "client.user.query", line: 3 })),
      })

      expect(result.symbols[0]?.effects.map((effect) => effect.plugin)).toEqual(["effects-sure"])
      expect(result.declinedCalls).toEqual([])
    })

    it("keeps one entry per declining plugin, in config order, and the call once", async () => {
      const result = await extractOneSymbol({
        effects: [
          declining,
          stubEffectsPlugin("effects-also", () => ({ declined: "effects-also:raw" })),
        ],
        body: bodyCalling(makeCall({ target: "client.user.query", line: 3 })),
      })

      expect(result.symbols[0]?.calls.map((call) => call.target)).toEqual(["client.user.query"])
      expect(result.declinedCalls.map((entry) => [entry.plugin, entry.reason])).toEqual([
        ["effects-wary", "effects-wary:ambiguous-query"],
        ["effects-also", "effects-also:raw"],
      ])
    })

    it.each([
      ["an empty reason", ""],
      ["a blank reason", "  "],
      ["a reason that is not a string", 7 as never],
    ])("ends the run for %s, a fault in the plugin", async (_label, declined) => {
      const error = await errorFrom(CoreError, () =>
        extractOneSymbol({
          effects: [stubEffectsPlugin("effects-mute", () => ({ declined }))],
          body: bodyCalling(makeCall({ target: "client.user.query" })),
        }),
      )
      expect(error).toMatchObject({ code: "scan-plugin-misconfigured", value: "effects-mute" })
    })

    it("ends the run for a reason it refuses, whatever a later plugin answers", async () => {
      const error = await errorFrom(CoreError, () =>
        extractOneSymbol({
          effects: [
            stubEffectsPlugin("effects-mute", () => ({ declined: "" })),
            stubEffectsPlugin("effects-sure", () => CLASSIFIED),
          ],
          body: bodyCalling(makeCall({ target: "client.user.query" })),
        }),
      )
      expect(error).toMatchObject({ code: "scan-plugin-misconfigured", value: "effects-mute" })
    })

    it.each([
      ["a reason", "effects-torn:raw"],
      ["an undefined reason", undefined],
    ])(
      "ends the run for a classification that carries %s too, rather than reading it as either",
      async (_label, declined) => {
        const error = await errorFrom(CoreError, () =>
          extractOneSymbol({
            effects: [stubEffectsPlugin("effects-torn", () => ({ ...CLASSIFIED, declined }))],
            body: bodyCalling(makeCall({ target: "client.user.query" })),
          }),
        )
        expect(error).toMatchObject({ code: "scan-plugin-misconfigured", value: "effects-torn" })
        expect(error.message).toContain("both `effectId` and `declined`")
      },
    )
  })

  describe("a call a plugin's dropsCall drops", () => {
    const CLASSIFIED: EffectClassification = {
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-sure:write",
    }

    function dropping(name: string, dropped: (call: CallCandidate) => unknown): EffectPlugin {
      return { ...stubEffectsPlugin(name, () => null), dropsCall: dropped as never }
    }

    it("is left out of effects and calls, and no plugin is asked to classify it, whatever the order", async () => {
      const classified: string[] = []
      const result = await extractOneSymbol({
        effects: [
          stubEffectsPlugin("effects-sure", (call) => {
            classified.push(call.target)
            return CLASSIFIED
          }),
          dropping("effects-logs", (call) => call.target === "log.info"),
        ],
        body: bodyCalling(
          makeCall({ target: "log.info", line: 3 }),
          makeCall({ target: "orders.save", line: 4 }),
        ),
      })

      expect(result.symbols[0]?.effects.map((effect) => effect.target)).toEqual(["orders.save"])
      expect(result.symbols[0]?.calls).toEqual([])
      expect(classified).toEqual(["orders.save"])
    })

    it("is kept where config.keep names it, and no dropsCall is asked about it", async () => {
      const askedToDrop: string[] = []
      const result = await extractOneSymbol({
        config: { keep: ["log.audit"] },
        effects: [
          dropping("effects-logs", (call) => {
            askedToDrop.push(call.target)
            return true
          }),
        ],
        body: bodyCalling(
          makeCall({ target: "log.audit", line: 3 }),
          makeCall({ target: "log.info", line: 4 }),
        ),
      })

      expect(result.symbols[0]?.calls.map((call) => call.target)).toEqual(["log.audit"])
      expect(askedToDrop).toEqual(["log.info"])
    })

    it("is asked of a call no prefix drops, after each plugin's dropsCall before it says false", async () => {
      const asked: string[] = []
      await extractOneSymbol({
        config: { suppress: ["metrics"] },
        effects: [
          dropping("effects-first", (call) => {
            asked.push(`first ${call.target}`)
            return call.target === "log.info"
          }),
          dropping("effects-second", (call) => {
            asked.push(`second ${call.target}`)
            return false
          }),
        ],
        body: bodyCalling(
          makeCall({ target: "console.log" }),
          makeCall({ target: "metrics.count" }),
          makeCall({ target: "log.info" }),
          makeCall({ target: "orders.save" }),
        ),
      })

      expect(asked).toEqual(["first log.info", "first orders.save", "second orders.save"])
    })

    it("ends the run for a Promise, a fault in the plugin", async () => {
      const error = await errorFrom(CoreError, () =>
        extractOneSymbol({
          effects: [dropping("effects-loose", () => Promise.resolve(true))],
          body: bodyCalling(makeCall({ target: "log.info" })),
        }),
      )
      expect(error).toMatchObject({ code: "scan-plugin-misconfigured", value: "effects-loose" })
      expect(error.message).toContain("sync contract")
    })

    it.each<[string, () => unknown, "threw" | "answered", string]>([
      [
        "a throw",
        () => {
          throw new Error("no logger here")
        },
        "threw",
        "no logger here",
      ],
      [
        "a value that is not a boolean",
        () => "yes",
        "answered",
        "dropsCall() answered a string, not a boolean",
      ],
      ["nothing", () => undefined, "answered", "dropsCall() answered undefined, not a boolean"],
    ])(
      "reads %s as false, so the next plugin drops the call or it is classified, and records it",
      async (_label, answer, cause, message) => {
        const call = makeCall({ target: "log.info", line: 3 })
        const failure = {
          plugin: "effects-loose",
          method: "dropsCall",
          file: "test.stub",
          symbolId: expect.any(String),
          target: "log.info",
          line: 3,
          cause,
          message,
        }
        const dropped = await extractOneSymbol({
          effects: [dropping("effects-loose", answer), dropping("effects-logs", () => true)],
          body: bodyCalling(call),
        })
        const alone = await extractOneSymbol({
          effects: [
            dropping("effects-loose", answer),
            stubEffectsPlugin("effects-sure", () => CLASSIFIED),
          ],
          body: bodyCalling(call),
        })

        expect(dropped.symbols[0]?.calls).toEqual([])
        expect(dropped.symbols[0]?.effects).toEqual([])
        expect(dropped.classifyFailures).toEqual([failure])
        expect(alone.symbols[0]?.effects.map((effect) => effect.target)).toEqual(["log.info"])
        expect(alone.classifyFailures).toEqual([failure])
      },
    )
  })

  it("keys each call's this binding by its call site, once for each side one key is written on", async () => {
    const result = await extractOneSymbol({
      body: bodyCalling(
        makeCall({ target: "this.make", line: 3, thisBinding: "class" }),
        makeCall({ target: "this.make", line: 3, thisBinding: "instance" }),
        makeCall({ target: "this.find", line: 4, thisBinding: "instance" }),
      ),
    })

    expect(result.thisBindings).toEqual([
      [makeCallSiteKey("test.stub", 3, "this.make"), "class"],
      [makeCallSiteKey("test.stub", 3, "this.make"), "instance"],
      [makeCallSiteKey("test.stub", 4, "this.find"), "instance"],
    ])
  })

  it("keys no binding for a classified call, a call with none, or a value it does not know", async () => {
    const result = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-db", (call) =>
          call.target === "this.save"
            ? { effectId: "db.write", confidence: "high", derivedBy: "effects-db:hit" }
            : null,
        ),
      ],
      body: bodyCalling(
        makeCall({ target: "this.save", line: 3, thisBinding: "instance" }),
        makeCall({ target: "this.run", line: 4, thisBinding: "module" as never }),
        makeCall({ target: "helper.run", line: 5 }),
      ),
    })

    expect(result.thisBindings).toEqual([])
  })

  it("keys each call's declared receiver type by its Symbol, its line and its target", async () => {
    const result = await extractOneSymbol({
      body: bodyCalling(
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
        makeCall({ target: "this.events.emit", line: 4, receiverType: "EventEmitter2" }),
      ),
    })

    expect(result.declaredReceiverTypes).toEqual([
      [makeSymbolCallKey("stub:test.stub#Fn", 3, "this.repo.find"), "UserRepository"],
      [makeSymbolCallKey("stub:test.stub#Fn", 4, "this.events.emit"), "EventEmitter2"],
    ])
  })

  it.each([
    [
      "a classified call",
      [makeCall({ target: "this.repo.save", line: 3, receiverType: "UserRepository" })],
    ],
    ["a call with none", [makeCall({ target: "this.repo.find", line: 3 })]],
    ["an empty type", [makeCall({ target: "this.repo.find", line: 3, receiverType: "" })]],
    [
      "calls on one key that name two types",
      [
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
        makeCall({ target: "this.repo.find", line: 3, receiverType: "AdminRepository" }),
      ],
    ],
    [
      "calls on one key of which one names none",
      [
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
        makeCall({ target: "this.repo.find", line: 3 }),
      ],
    ],
    [
      "calls on one key of which the first names none",
      [
        makeCall({ target: "this.repo.find", line: 3 }),
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
      ],
    ],
  ])("keys no declared receiver type for %s", async (_case, calls) => {
    const result = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-db", (call) =>
          call.target === "this.repo.save"
            ? { effectId: "db.write", confidence: "high", derivedBy: "effects-db:hit" }
            : null,
        ),
      ],
      body: bodyCalling(...calls),
    })

    expect(result.declaredReceiverTypes).toEqual([])
  })

  it("keys a classified call's type nowhere, so the surviving call on its key keeps its own", async () => {
    const result = await extractOneSymbol({
      effects: [
        stubEffectsPlugin("effects-db", (call) =>
          call.receiverType === "PrismaClient"
            ? { effectId: "db.write", confidence: "high", derivedBy: "effects-db:hit" }
            : null,
        ),
      ],
      body: bodyCalling(
        makeCall({ target: "this.repo.find", line: 3, receiverType: "PrismaClient" }),
        makeCall({ target: "this.repo.find", line: 3, receiverType: "UserRepository" }),
      ),
    })

    expect(result.declaredReceiverTypes).toEqual([
      [makeSymbolCallKey("stub:test.stub#Fn", 3, "this.repo.find"), "UserRepository"],
    ])
  })

  it.each([
    ["through an imported receiver", "importedReceiver", "importedReceivers"],
    ["whose leading name nothing declares", "unboundHead", "unboundHeads"],
    ["whose leading name a scope inside the module declares", "localHead", "localHeads"],
  ] as const)(
    "keys each call %s, and no key one of whose calls is not marked so",
    async (_marked, flag, keys) => {
      const marked = (line: number, value?: boolean) =>
        makeCall({
          target: "runtime.tick",
          line,
          ...(value === undefined ? {} : { [flag]: value }),
        })
      const result = await extractOneSymbol({
        body: bodyCalling(
          marked(3, true),
          marked(3, true),
          marked(4, true),
          marked(4),
          marked(5),
          marked(5, true),
          marked(6, false),
        ),
      })

      expect(result[keys]).toEqual([makeSymbolCallKey("stub:test.stub#Fn", 3, "runtime.tick")])
    },
  )

  it("keys the call each receiver is the result of, and no key whose calls name two or none", async () => {
    const through = (line: number, from?: number) =>
      makeCall({
        target: "s.run",
        line,
        ...(from === undefined ? {} : { receiverCall: { target: "make", line: from } }),
      })
    const result = await extractOneSymbol({
      body: bodyCalling(
        through(3, 2),
        through(3, 2),
        through(4, 2),
        through(4, 1),
        through(5),
        through(5, 2),
      ),
    })

    expect(result.receiverCalls).toEqual([
      [makeSymbolCallKey("stub:test.stub#Fn", 3, "s.run"), makeCallSiteKey("test.stub", 2, "make")],
    ])
  })

  it("hands every call of a file the same imports, which a plugin cannot change", async () => {
    const seen: ClassifyContext["file"]["imports"][] = []
    await extractOneSymbol({
      imports: [importEdge({ source: "./db", symbols: ["db"] })],
      body: bodyCalling(makeCall({ target: "db.find" }), makeCall({ target: "db.save" })),
      effects: [
        stubEffectsPlugin("effects-stub", (_call, ctx) => {
          seen.push(ctx.file.imports)
          return null
        }),
      ],
    })

    expect(seen).toHaveLength(2)
    expect(seen[0]).toBe(seen[1])
    expect(Object.isFrozen(seen[0])).toBe(true)
  })

  it("hands the effect plugin each owner decorator's receiver, and none for a bare one", async () => {
    const seen: ClassifyContext["owner"]["decorators"][] = []
    const candidate = stubCandidate("Fn", {
      decorators: [
        QUALIFIED_POST,
        { name: "Get", raw: "@Get()", arguments: [], boundary: false, line: 2 },
      ],
    })

    await extractOneSymbol({
      candidate,
      effects: [
        stubEffectsPlugin("effects-owner", (_call, ctx) => {
          seen.push(ctx.owner.decorators)
          return null
        }),
      ],
      body: bodyCalling(makeCall({ target: "db.save" })),
    })

    expect(seen).toStrictEqual([
      [
        { name: "Post", qualifier: "tsed", boundary: false },
        { name: "Get", boundary: false },
      ],
    ])
  })

  it("hands the effect plugin a boundary a framework plugin keyed on the qualified decorator", async () => {
    const seen: ClassifyContext["owner"]["decorators"][] = []
    const framework = stubFrameworkPlugin("framework-qualified", {
      classifySymbol: () => ({
        extKind: "framework:tsed:route",
        decoratorBoundaries: { "tsed.Post": true },
        derivedBy: "framework-qualified:hit",
      }),
    })

    await extractOneSymbol({
      candidate: stubCandidate("Fn", { decorators: [QUALIFIED_POST] }),
      frameworks: [framework],
      effects: [
        stubEffectsPlugin("effects-owner", (_call, ctx) => {
          seen.push(ctx.owner.decorators)
          return null
        }),
      ],
      body: bodyCalling(makeCall({ target: "db.save" })),
    })

    expect(seen).toStrictEqual([[{ name: "Post", qualifier: "tsed", boundary: true }]])
  })
})

const READ: EffectClassification = {
  effectId: "db.read",
  confidence: "high",
  derivedBy: "effects-stub:read",
}
const WRITE: EffectClassification = {
  ...READ,
  effectId: "db.write",
  derivedBy: "effects-stub:write",
}

function answering(
  name: string,
  answer: EffectClassification | EffectDecline | null,
  ms: number,
  asked: string[] = [],
) {
  return stubEffectsPlugin(name, (call) => {
    asked.push(call.target)
    spend(ms)
    return answer
  })
}

// 30 ms against the 10 ms floor overruns on any machine.
const SLOW_MS = 30
const FLOOR = { classifyTimeoutMs: 10 }

describe("runFilePipeline — a classification that ran past its budget", () => {
  it("is kept, and no later plugin is asked", async () => {
    const asked: string[] = []
    const { symbols, timeoutEvents } = await extractOneSymbol({
      config: FLOOR,
      effects: [
        answering("effects-slow", READ, SLOW_MS),
        answering("effects-next", WRITE, 0, asked),
      ],
      body: bodyCalling(makeCall({ target: "db.query" })),
    })

    expect(timeoutEvents.map((e) => e.plugin)).toEqual(["effects-slow"])
    expect(symbols[0]?.effects.map((e) => [e.id, e.target, e.plugin])).toEqual([
      ["db.read", "db.query", "effects-slow"],
    ])
    expect(symbols[0]?.calls).toEqual([])
    expect(asked).toEqual([])
  })

  it("passes a null on to the next plugin, as a fast null would", async () => {
    const { symbols, timeoutEvents } = await extractOneSymbol({
      config: FLOOR,
      effects: [answering("effects-slow", null, SLOW_MS), answering("effects-next", READ, 0)],
      body: bodyCalling(makeCall({ target: "db.query" })),
    })

    // The next plugin is timed against the same 10 ms, so only the slow one's overrun is certain.
    expect(timeoutEvents.filter((e) => e.plugin === "effects-slow")).toHaveLength(1)
    expect(symbols[0]?.effects.map((e) => [e.id, e.plugin])).toEqual([["db.read", "effects-next"]])
  })

  it("keeps a decline, as a fast decline would", async () => {
    const { symbols, timeoutEvents, declinedCalls } = await extractOneSymbol({
      config: FLOOR,
      effects: [
        answering("effects-slow", { declined: "effects-slow:raw" }, SLOW_MS),
        answering("effects-next", null, 0),
      ],
      body: bodyCalling(makeCall({ target: "db.query", line: 2 })),
    })

    expect(timeoutEvents.filter((e) => e.plugin === "effects-slow")).toHaveLength(1)
    expect(symbols[0]?.calls.map((call) => call.target)).toEqual(["db.query"])
    expect(declinedCalls).toEqual([
      {
        plugin: "effects-slow",
        symbolId: "stub:test.stub#Fn",
        target: "db.query",
        line: 2,
        reason: "effects-slow:raw",
      },
    ])
  })

  it("leaves the Symbol, fingerprint included, as a fast run leaves it", async () => {
    const classifiedIn = (classifyTimeoutMs: number, ms: number) =>
      extractOneSymbol({
        config: { classifyTimeoutMs },
        effects: [answering("effects-slow", READ, ms)],
        body: bodyCalling(makeCall({ target: "db.query" })),
      })
    const slow = await classifiedIn(FLOOR.classifyTimeoutMs, SLOW_MS)
    const fast = await classifiedIn(5000, 0)

    expect(slow.timeoutEvents).toHaveLength(1)
    expect(fast.timeoutEvents).toEqual([])
    expect(fast.symbols[0]?.effects.map((e) => e.id)).toEqual(["db.read"])
    // `logic` hashes an effect by its target alone, so only the whole Symbol shows a lost confidence.
    expect(slow.symbols).toEqual(fast.symbols)
  })
})
