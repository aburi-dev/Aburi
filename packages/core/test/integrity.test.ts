import irSchema from "@aburi/schema/aburi.ir.v1.json" with { type: "json" }
import {
  component,
  dependency,
  effect,
  makeIR,
  type PublicNameOverrides,
  publicModule,
  relativePath,
  withShape,
  zeroFp,
} from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeLanguageId } from "../src/id"
import {
  assertIRIntegrity,
  CORE_EFFECTS,
  CoreError,
  checkIRIntegrity,
  isCoreEffectId,
  shapeFingerprint,
} from "../src/index"
import { makeSymbol, type SymbolOverrides } from "./fixtures/ir"
import { WORKSPACE_PATH_CASES } from "./fixtures/paths"

function sourceAt(file: string) {
  return { file, startLine: 1, endLine: 1, startColumn: null, endColumn: null }
}

const DROPPED_INTERFACE = {
  kind: "interface",
  dropped: true,
  dropReason: "interface (data model)",
  fingerprint: zeroFp(),
} as const
const INVOICE_SHAPE = [{ name: "id", text: "id: string" }]
const INVOICE_HASHED = { ...zeroFp(), shape: shapeFingerprint(INVOICE_SHAPE) }
const SHELTER_FIELDS = [{ name: "cats", text: "private cats: string[] = []" }]

function irWith(build: (ir: IR) => void): IR {
  const ir = makeIR()
  build(ir)
  return ir
}

function violationsOf(ir: IR, invariant: number) {
  return checkIRIntegrity(ir).filter((v) => v.invariant === invariant)
}

describe("checkIRIntegrity", () => {
  it("says nothing about an empty Document", () => {
    expect(checkIRIntegrity(makeIR())).toEqual([])
  })

  it.each<[string, (ir: IR) => void]>([
    [
      "a core effect id and an x-prefixed one",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", {
            effects: [
              effect({ id: "db.write", target: "prisma.user.create", plugin: "p", line: 1 }),
              effect({
                id: "x-stripe:charge",
                target: "stripe.charges.create",
                plugin: "p",
                line: 2,
              }),
            ],
          }),
        ]
      },
    ],
    [
      "no extKind and a multi-segment one",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#a", { extKind: null }),
          makeSymbol("ts:src/a.ts#b", { extKind: "framework:nestjs:controller" }),
        ]
      },
    ],
    [
      "a Symbol in a declared Component",
      (ir) => {
        ir.components = [component({ id: "billing", name: "billing" })]
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { component: "billing" })]
      },
    ],
    [
      "a test file whose Symbols all carry inTestFile, beside a file whose Symbols carry none",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.test.ts#a", { inTestFile: true }),
          makeSymbol("ts:src/a.test.ts#b", { inTestFile: true }),
          makeSymbol("ts:src/a.ts#c"),
        ]
      },
    ],
    [
      "a dropped and a kept Symbol, each with its members and their hash",
      (ir) => {
        ir.symbols = [
          withShape(
            makeSymbol("ts:src/a.ts#Invoice", DROPPED_INTERFACE),
            INVOICE_SHAPE,
            shapeFingerprint,
          ),
          withShape(
            makeSymbol("ts:src/a.ts#Ledger", { kind: "namespace" }),
            INVOICE_SHAPE,
            shapeFingerprint,
          ),
        ]
      },
    ],
    [
      "a kept class with the data members it declares",
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#Shelter", { kind: "class", fields: SHELTER_FIELDS })]
      },
    ],
  ])("accepts %s", (_what, build) => {
    expect(checkIRIntegrity(irWith(build))).toEqual([])
  })

  it.each<[string, number, (ir: IR) => void]>([
    [
      "two Symbols under one id",
      1,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo"), makeSymbol("ts:src/a.ts#foo")]
      },
    ],
    [
      "two Components under one id",
      2,
      (ir) => {
        ir.components = [
          component({ id: "a", name: "A" }),
          component({ id: "a", name: "A2", roots: ["apps/a2"] }),
        ]
      },
    ],
    [
      "a Symbol in an undeclared Component",
      3,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { component: "missing" })]
      },
    ],
    [
      "a dropped Symbol without a dropReason",
      5,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { dropped: true, dropReason: null })]
      },
    ],
    [
      "a dropped Symbol whose dropReason is blank",
      5,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { dropped: true, dropReason: "  " })]
      },
    ],
    [
      "a confidence outside the enum",
      6,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { confidence: "experimental" as never })]
      },
    ],
    [
      "an effect id neither in the core vocabulary nor x-prefixed",
      7,
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", {
            effects: [effect({ id: "unknown.effect", target: "x", plugin: "p" })],
          }),
        ]
      },
    ],
    [
      "a kind outside the enum",
      8,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { kind: "macro" as never })]
      },
    ],
    [
      "an extKind with a single segment",
      9,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { extKind: "fponly" })]
      },
    ],
    ...(
      [
        ["members without their hash", { shape: INVOICE_SHAPE }],
        ["a members hash without the members", { fingerprint: INVOICE_HASHED }],
        [
          "a members hash taken over other members",
          { shape: [{ name: "id", text: "id?: string" }], fingerprint: INVOICE_HASHED },
        ],
      ] satisfies [string, SymbolOverrides][]
    ).map(([what, overrides]): [string, number, (ir: IR) => void] => [
      what,
      24,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#Invoice", { ...DROPPED_INTERFACE, ...overrides })]
      },
    ]),
    ...(
      [
        ["data members on a Symbol that is no class", { fields: SHELTER_FIELDS }],
        [
          "data members on a dropped class",
          {
            kind: "class",
            dropped: true,
            dropReason: "class (data model)",
            fields: SHELTER_FIELDS,
          },
        ],
        ["an empty list of data members", { kind: "class", fields: [] }],
      ] satisfies [string, SymbolOverrides][]
    ).map(([what, overrides]): [string, number, (ir: IR) => void] => [
      what,
      25,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#Shelter", overrides)]
      },
    ]),
    ...(["inTestFile", "inGeneratedFile"] as const).map(
      (mark): [string, number, (ir: IR) => void] => [
        `a file only some of whose Symbols carry ${mark}`,
        23,
        (ir) => {
          ir.symbols = [
            makeSymbol("ts:src/a.ts#a"),
            makeSymbol("ts:src/a.ts#b", { [mark]: true }),
            makeSymbol("ts:src/a.ts#c"),
          ]
        },
      ],
    ),
  ])("flags %s under invariant %i", (_what, invariant, build) => {
    expect(violationsOf(irWith(build), invariant)).toHaveLength(1)
  })

  it("answers the shared path table at every path site, with the stated reason", () => {
    for (const { path, root, why } of WORKSPACE_PATH_CASES) {
      const ir = irWith((ir) => {
        ir.components = [
          component({
            id: "a",
            name: "a",
            roots: [path],
            publicModules: [
              publicModule(path),
              publicModule("src/index.ts", { name: "ns", file: path, member: "*" }),
            ],
          }),
        ]
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { source: sourceAt(path) })]
        ir.workspace.managers = [{ tool: "pnpm", roots: [relativePath(path)] }]
      })

      const tenth = violationsOf(ir, 10)
      const label = `${JSON.stringify(path)} (${why})`
      if (root.ok) {
        expect(tenth, label).toEqual([])
        continue
      }
      expect(new Set(tenth.map((v) => v.subject)), label).toEqual(
        new Set([
          `components[id=a].publicModules[file=${path}]`,
          "components[id=a].publicModules[file=src/index.ts]",
          "components[id=a].roots",
          "ts:src/a.ts#foo",
          "workspace.managers[tool=pnpm].roots",
        ]),
      )
      for (const violation of tenth) {
        expect(violation.message, `${label} @ ${violation.subject}`).toContain(root.reason)
      }
    }
  })
})

describe("checkIRIntegrity — publicApi entries", () => {
  function withPublicApi(byComponent: Record<string, string[]>): IR {
    return irWith((ir) => {
      ir.components = Object.entries(byComponent).map(([id, publicApi]) =>
        component({ id, name: id, publicApi }),
      )
    })
  }

  it.each([
    ["an empty entry", "", "entry is empty"],
    [
      "an entry holding a backslash",
      "src\\index.ts",
      'entry "src\\index.ts" contains a backslash; write "/" as the separator',
    ],
  ])("refuses %s, as the schema does", (_what, entry, message) => {
    expect(checkIRIntegrity(withPublicApi({ a: [entry] }))).toEqual([
      { invariant: 10, subject: "components[id=a].publicApi", message },
    ])
  })

  it("refuses every such entry, past a clean one and in every component", () => {
    const ir = withPublicApi({ a: ["lib/index.ts", "src\\index.ts"], b: [""] })

    expect(checkIRIntegrity(ir).map((v) => v.subject)).toEqual([
      "components[id=a].publicApi",
      "components[id=b].publicApi",
    ])
  })

  it("holds an entry to no rule about where a path points, since it is a glob or a Symbol id", () => {
    const ir = withPublicApi({
      a: ["../shared/**", "./src/**", "/abs/index.ts", "ts:src/a.ts#Invoice"],
    })

    expect(checkIRIntegrity(ir)).toEqual([])
  })
})

describe("checkIRIntegrity — where a public name leads", () => {
  const leading = (to: Omit<PublicNameOverrides, "name">): IR =>
    irWith((ir) => {
      ir.symbols = [makeSymbol("ts:src/db.ts#save")]
      ir.components = [
        component({
          id: "a",
          name: "a",
          publicModules: [publicModule("src/index.ts", { name: "save", ...to })],
        }),
      ]
    })

  it.each<[string, Omit<PublicNameOverrides, "name">]>([
    ["a Symbol of the Document", { symbols: ["ts:src/db.ts#save"] }],
    ["a package, under another name", { package: "lib", member: "store" }],
    ["a module it takes whole", { file: "src/db.ts", member: "*" }],
    ["nowhere the scan can say", {}],
  ])("takes one that leads to %s", (_what, to) => {
    expect(checkIRIntegrity(leading(to))).toEqual([])
  })

  it.each<[string, Omit<PublicNameOverrides, "name">, string]>([
    [
      "a Symbol the Document does not hold",
      { symbols: ["ts:src/db.ts#load"] },
      '"save" leads to ts:src/db.ts#load, which is no symbols[].id',
    ],
    [
      "a Symbol and a package",
      { symbols: ["ts:src/db.ts#save"], package: "lib" },
      '"save" leads to symbols and package at once',
    ],
    [
      "a package and a file",
      { package: "lib", file: "src/db.ts" },
      '"save" leads to package and file at once',
    ],
  ])("refuses one that leads to %s", (_what, to, message) => {
    expect(checkIRIntegrity(leading(to))).toEqual([
      { invariant: 27, subject: "components[id=a].publicModules[file=src/index.ts]", message },
    ])
  })
})

describe("isCoreEffectId", () => {
  it.each([
    ["db.write", true],
    ["process.signal", true],
    ["x-stripe:charge", false],
    ["db.upsert", false],
  ])("answers %j with %s: only the core vocabulary is ownerless", (id, core) => {
    expect(isCoreEffectId(id)).toBe(core)
  })
})

describe("CORE_EFFECTS", () => {
  it("is the schema's core EffectId enum, in its order, each id described", () => {
    const [core] = irSchema.$defs.EffectId.oneOf

    expect(CORE_EFFECTS.map((effect) => effect.id)).toEqual(core?.enum)
    expect(CORE_EFFECTS.filter((effect) => effect.description.trim() === "")).toEqual([])
  })
})

describe("assertIRIntegrity", () => {
  it("does not throw on a clean Document", () => {
    expect(() => assertIRIntegrity(makeIR())).not.toThrow()
  })

  it("throws one CoreError carrying every violation and naming each in its message", () => {
    const ir = irWith((ir) => {
      ir.symbols = [makeSymbol("ts:src/a.ts#foo"), makeSymbol("ts:src/a.ts#foo")]
    })

    expect(() => assertIRIntegrity(ir)).toThrow(CoreError)
    expect(() => assertIRIntegrity(ir)).toThrowError(
      expect.objectContaining({
        code: "integrity-violation",
        violations: checkIRIntegrity(ir),
        message: expect.stringContaining("[#1] ts:src/a.ts#foo: duplicate Symbol id"),
      }),
    )
  })
})

describe("checkIRIntegrity — id namespaces and grammars", () => {
  it.each<[string, number, (ir: IR) => void]>([
    [
      "a Symbol id in the reserved `slice:` namespace",
      16,
      (ir) => {
        ir.symbols = [makeSymbol("slice:src/a.ts#foo")]
      },
    ],
    [
      "a Dependency endpoint in the reserved `slice:` namespace",
      16,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo")]
        ir.dependencies = [
          dependency({ from: "ts:src/a.ts#foo", to: "slice:src/b.ts#bar", via: "import" }),
        ]
      },
    ],
    [
      "a Symbol id that leaves the workspace",
      17,
      (ir) => {
        ir.symbols = [makeSymbol("ts:../../etc/passwd#foo")]
      },
    ],
    [
      "a Symbol id whose qualified name has an empty segment",
      17,
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#A.", { name: "A" })]
      },
    ],
    [
      "a Component id that is not kebab-case",
      17,
      (ir) => {
        ir.components = [component({ id: "Billing", name: "Billing" })]
      },
    ],
  ])("flags %s under invariant %i", (_what, invariant, build) => {
    expect(violationsOf(irWith(build), invariant)).toHaveLength(1)
  })

  it("flags a malformed Symbol.name even when the id is well-formed", () => {
    const ir = irWith((ir) => {
      ir.symbols = [makeSymbol("ts:src/a.ts#A", { name: "A." })]
    })
    const violations = violationsOf(ir, 17)
    expect(violations).toHaveLength(1)
    expect(violations[0]?.message).toContain("Symbol.name")
  })

  it("leaves a language token that merely starts with the reserved one alone", () => {
    const ir = irWith((ir) => {
      ir.symbols = [makeSymbol("slicer:src/a.ts#foo"), makeSymbol("ts:src/b.ts#bar")]
    })
    expect(violationsOf(ir, 16)).toEqual([])
  })

  it("accepts the ids the constructors produce, including digit-leading components", () => {
    const ir = irWith((ir) => {
      ir.symbols = [
        makeSymbol("ts:src/a.ts#Cls::fromJson", { component: "3d-renderer" }),
        makeSymbol("ts:src/b.ts#<default>", { component: "3d-renderer" }),
      ]
      ir.components = [component({ id: "3d-renderer", name: "3d-renderer" })]
    })
    expect(violationsOf(ir, 17)).toEqual([])
  })
})

describe("checkIRIntegrity — workspace.languages", () => {
  it.each<[string, (ir: IR) => void, string]>([
    [
      "an empty list",
      (ir) => {
        ir.workspace.languages = []
      },
      "workspace.languages",
    ],
    [
      "a plugin manifest name in place of a LanguageId",
      (ir) => {
        ir.workspace.languages = ["lang-typescript" as unknown as IR["workspace"]["languages"][0]]
      },
      "workspace.languages",
    ],
    [
      "a Symbol whose language is not declared",
      (ir) => {
        ir.symbols = [makeSymbol("py:src/a.py#alpha", { language: makeLanguageId("py") })]
      },
      "py:src/a.py#alpha",
    ],
  ])("flags %s", (_what, build, subject) => {
    expect(violationsOf(irWith(build), 18).map((v) => v.subject)).toEqual([subject])
  })

  it("accepts a declared language that produced no Symbol", () => {
    const ir = irWith((ir) => {
      ir.workspace.languages = [makeLanguageId("ts"), makeLanguageId("py")]
      ir.symbols = [makeSymbol("ts:src/a.ts#alpha")]
    })
    expect(violationsOf(ir, 18)).toEqual([])
  })
})

describe("checkIRIntegrity — Unicode normalization", () => {
  const decomposed = "cafe\u0301"
  const composed = "caf\u00e9"

  it.each<[string, (ir: IR) => void]>([
    [
      "components[].roots",
      (ir) => {
        ir.components = [component({ id: "a", name: "a", roots: [`apps/${decomposed}`] })]
      },
    ],
    [
      "components[].publicApi",
      (ir) => {
        ir.components = [component({ id: "a", name: "a", publicApi: [`src/${decomposed}.ts`] })]
      },
    ],
    [
      "components[].publicModules[].names[]",
      (ir) => {
        const publicModules = [publicModule("src/index.ts", decomposed)]
        ir.components = [component({ id: "a", name: "a", publicModules })]
      },
    ],
    [
      "workspace.managers[].roots",
      (ir) => {
        ir.workspace.managers = [{ tool: "pnpm", roots: [relativePath(`apps/${decomposed}`)] }]
      },
    ],
    [
      "symbols[].source.file",
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { source: sourceAt(`${decomposed}.ts`) })]
      },
    ],
    [
      "symbols[].effects[].target",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", {
            effects: [effect({ id: "db.write", target: decomposed, plugin: "p" })],
          }),
        ]
      },
    ],
    [
      "symbols[].effects[].clauses[]",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", {
            effects: [
              effect({
                id: "db.write",
                target: "x",
                plugin: "p",
                clauses: [`where.${decomposed}`],
              }),
            ],
          }),
        ]
      },
    ],
    [
      "symbols[].calls[].target",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", {
            calls: [{ target: decomposed, line: 1, resolved: null }],
          }),
        ]
      },
    ],
    [
      "symbols[].shape[]",
      (ir) => {
        ir.symbols = [
          withShape(
            makeSymbol("ts:src/a.ts#Shape", DROPPED_INTERFACE),
            [{ name: decomposed, text: "id: string" }],
            shapeFingerprint,
          ),
        ]
      },
    ],
    ...(["name", "text"] as const).map((key): [string, (ir: IR) => void] => [
      `symbols[].fields[].${key}`,
      (ir) => {
        const field = { name: "cats", text: "cats = []", [key]: decomposed }
        ir.symbols = [makeSymbol("ts:src/a.ts#Shelter", { kind: "class", fields: [field] })]
      },
    ]),
    [
      "symbols[].middleware[]",
      (ir) => {
        ir.symbols = [makeSymbol("ts:src/a.ts#foo", { middleware: [decomposed] })]
      },
    ],
    [
      "dependencies[] endpoints",
      (ir) => {
        ir.components = [component({ id: "a", name: "a" }), component({ id: "b", name: "b" })]
        ir.dependencies = [dependency({ from: "a", to: decomposed, via: "import" })]
      },
    ],
    [
      "stats.declinedCalls[].target",
      (ir) => {
        ir.symbols = [
          makeSymbol("ts:src/a.ts#foo", { calls: [{ target: "q", line: 1, resolved: null }] }),
        ]
        ir.stats.declinedCalls = [
          { symbolId: "ts:src/a.ts#foo", target: decomposed, line: 1, plugin: "p", reason: "r" },
        ]
      },
    ],
  ])("reports %s", (_what, build) => {
    expect(violationsOf(irWith(build), 19)).toHaveLength(1)
  })

  it("says nothing about a Document that is already normalized", () => {
    const ir = irWith((ir) => {
      ir.components = [component({ id: "a", name: "a", roots: [`apps/${composed}`] })]
      ir.symbols = [
        makeSymbol("ts:src/a.ts#foo", { calls: [{ target: composed, line: 1, resolved: null }] }),
      ]
    })
    expect(checkIRIntegrity(ir)).toEqual([])
  })

  it("leaves the strings a Document only quotes alone: decorator source, signature types, a decline's reason", () => {
    const ir = irWith((ir) => {
      ir.symbols = [
        makeSymbol("ts:src/a.ts#foo", {
          calls: [{ target: "q", line: 1, resolved: null }],
          decorators: [
            { name: "D", raw: `D("${decomposed}")`, arguments: [], boundary: false, line: 1 },
          ],
          signature: {
            inputs: [{ name: "x", type: `"${decomposed}"` }],
            outputs: [`"${decomposed}"`],
            throws: [],
            async: false,
            generator: false,
            typeParameters: [],
          },
        }),
      ]
      ir.stats.declinedCalls = [
        { symbolId: "ts:src/a.ts#foo", target: "q", line: 1, plugin: "p", reason: decomposed },
      ]
    })
    expect(checkIRIntegrity(ir)).toEqual([])
  })

  it("names both spellings by code point, since they render identically", () => {
    const ir = irWith((ir) => {
      ir.symbols = [
        makeSymbol("ts:src/a.ts#foo", { calls: [{ target: decomposed, line: 1, resolved: null }] }),
      ]
    })
    const message = violationsOf(ir, 19)[0]?.message ?? ""
    expect(message).toContain("U+0065 U+0301")
    expect(message).toContain("U+00E9")
  })

  it("leaves a non-NFC Symbol id to the id-shape check, which refuses it in its own right", () => {
    const ir = irWith((ir) => {
      ir.symbols = [makeSymbol(`ts:src/a.ts#${decomposed}`, { name: "foo" })]
    })
    expect(violationsOf(ir, 17)).toHaveLength(1)
    expect(violationsOf(ir, 19)).toEqual([])
  })

  it("reports a non-NFC Symbol.name here, because the id-shape check does not catch it", () => {
    const ir = irWith((ir) => {
      ir.symbols = [makeSymbol("ts:src/a.ts#foo", { name: decomposed })]
    })
    expect(violationsOf(ir, 17)).toEqual([])
    expect(violationsOf(ir, 19)[0]?.message).toContain("name")
  })

  it("refuses NFKC as a substitute: compatibility folding is not normalization here", () => {
    const ir = irWith((ir) => {
      ir.components = [component({ id: "a", name: "a", roots: ["apps/\uFB01le", "apps/\uFF21pp"] })]
    })
    expect(violationsOf(ir, 19)).toEqual([])
  })
})
