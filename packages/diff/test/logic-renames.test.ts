import { logicFingerprint, normalizeRuleText } from "@aburi/core"
import { call, effect, makeSymbol, rule, sig } from "@aburi/test-support"
import type { FieldMember, Symbol as IRSymbol, LogicRename } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { SymbolPair } from "../src"
import { renameReader } from "../src/renames/explain"

const FILE = "src/shelter.ts"

function idOf(qualifiedName: string, file = FILE): string {
  return `ts:${file}#${qualifiedName}`
}

function declared(
  qualifiedName: string,
  overrides: Omit<Partial<IRSymbol>, "id" | "name" | "source"> = {},
  file = FILE,
): IRSymbol {
  const member = /[.:]/.test(qualifiedName)
  const made = makeSymbol({
    kind: member ? "method" : "function",
    ...overrides,
    id: idOf(qualifiedName, file),
    name: qualifiedName,
  })
  return { ...made, fingerprint: { ...made.fingerprint, logic: logicFingerprint(made) } }
}

/** A Symbol of one guard per condition, each written as the scan writes a rule's text. */
function guarded(qualifiedName: string, ...conditions: string[]): IRSymbol {
  return declared(qualifiedName, {
    rules: conditions.map((condition, line) =>
      rule({ type: "guard", condition: normalizeRuleText(condition), line }),
    ),
  })
}

function field(name: string, text = `private ${name}: string[] = []`): FieldMember {
  return { name, text }
}

function classOf(name: string, ...fields: FieldMember[]): IRSymbol {
  return declared(name, { kind: "class", ...(fields.length === 0 ? {} : { fields }) })
}

/** The shelter before and after its `storedCats` field is renamed `cats`. */
const before = classOf("Shelter", field("storedCats"))
const after = classOf("Shelter", field("cats"))

/**
 * What the explainer says of each pair whose logic changed, by the head's name. Symbols of one id
 * pair, and so does each `[base name, head name]` of `renamed`, as the matcher would have paired them.
 */
function explained(
  base: readonly IRSymbol[],
  head: readonly IRSymbol[],
  renamed: ReadonlyArray<readonly [string, string]> = [],
): Record<string, LogicRename[]> {
  const heads = new Map<string, IRSymbol>(head.map((symbol) => [symbol.id, symbol]))
  const partners = new Map(renamed.map(([from, to]) => [idOf(from), idOf(to)]))
  const pairs: SymbolPair[] = base.flatMap((symbol) => {
    const partner = heads.get(partners.get(symbol.id) ?? symbol.id)
    return partner === undefined ? [] : [{ base: symbol, head: partner, rationale: "id-match" }]
  })
  const { logicRenames } = renameReader(base, head, pairs)
  return Object.fromEntries(
    pairs
      .filter((pair) => pair.base.fingerprint.logic !== pair.head.fingerprint.logic)
      .map((pair) => [pair.head.name, logicRenames(pair)]),
  )
}

const FIELD_RENAMED: LogicRename = {
  kind: "field",
  from: "Shelter.storedCats",
  to: "Shelter.cats",
}

describe("renameReader — a field renamed across a class", () => {
  it("accounts for every member whose rules and effects read the field under its new name", () => {
    const base = [
      before,
      declared("Shelter.adopt", {
        rules: [rule({ type: "guard", condition: "this.storedCats.includes(name)" })],
        effects: [effect({ id: "db.write", target: "this.storedCats.save", plugin: "test" })],
        calls: [call({ target: "this.storedCats.push" })],
      }),
      guarded("Shelter.release", "this.storedCats.length === 0"),
    ]
    const head = [
      after,
      declared("Shelter.adopt", {
        rules: [rule({ type: "guard", condition: "this.cats.includes(name)" })],
        effects: [effect({ id: "db.write", target: "this.cats.save", plugin: "test" })],
        calls: [call({ target: "this.cats.push" })],
      }),
      guarded("Shelter.release", "this.cats.length === 0"),
    ]

    expect(explained(base, head)).toEqual({
      "Shelter.adopt": [FIELD_RENAMED],
      "Shelter.release": [FIELD_RENAMED],
    })
  })

  it("leaves the static members' this apart from the instance members'", () => {
    const keeper = guarded("Shelter::count", "this.storedCats > 0")
    const base = [before, keeper, guarded("Shelter.release", "this.storedCats.length === 0")]
    const head = [after, keeper, guarded("Shelter.release", "this.cats.length === 0")]

    expect(explained(base, head)).toEqual({ "Shelter.release": [FIELD_RENAMED] })
  })

  it("reads a field the class declares static off its static members", () => {
    const counted = (name: string) =>
      classOf("Shelter", field("storedCats"), { name, text: `static ${name} = 0`, static: true })
    const base = [counted("total"), guarded("Shelter::count", "this.total > 0")]
    const head = [counted("sum"), guarded("Shelter::count", "this.sum > 0")]

    expect(explained(base, head)).toEqual({
      "Shelter::count": [{ kind: "field", from: "Shelter::total", to: "Shelter::sum" }],
    })
  })

  it("names the head's class where the class was renamed with it", () => {
    const base = [before, guarded("Shelter.release", "this.storedCats.length === 0")]
    const head = [
      classOf("Haven", field("cats")),
      guarded("Haven.release", "this.cats.length === 0"),
    ]

    expect(
      explained(base, head, [
        ["Shelter", "Haven"],
        ["Shelter.release", "Haven.release"],
      ]),
    ).toEqual({
      "Haven.release": [{ kind: "field", from: "Shelter.storedCats", to: "Haven.cats" }],
    })
  })

  it.each([
    ["in a string", 'this.storedCats.has("storedCats")', 'this.cats.has("storedCats")'],
    [
      "beside a regular expression that holds a quote",
      "/'/.test(name) && this.storedCats.length > 0",
      "/'/.test(name) && this.cats.length > 0",
    ],
  ])("reads the field apart from a name %s", (_label, was, is) => {
    const base = [before, guarded("Shelter.release", was)]
    const head = [after, guarded("Shelter.release", is)]

    expect(explained(base, head)).toEqual({ "Shelter.release": [FIELD_RENAMED] })
  })

  it("reads the field in what a condition was given", () => {
    const release = (given: string) =>
      declared("Shelter.release", {
        rules: [rule({ type: "guard", condition: "empty", given: [given] })],
      })
    const base = [before, release("empty = this.storedCats.length === 0")]

    expect(explained(base, [after, release("empty = this.cats.length === 0")])).toEqual({
      "Shelter.release": [FIELD_RENAMED],
    })
    expect(explained(base, [after, release("empty = this.cats.length === 1")])).toEqual({
      "Shelter.release": [],
    })
  })

  it("compares a rule the longer name cuts at the limit as far as the head shows it", () => {
    const tail = `${"ready && ".repeat(10)}done`
    const base = [
      classOf("Shelter", field("cats")),
      guarded("Shelter.release", `this.cats.length > 0 && ${tail}`),
    ]
    const head = [
      classOf("Shelter", field("storedCats")),
      guarded("Shelter.release", `this.storedCats.length > 0 && ${tail}`),
    ]

    expect(base[1]?.rules[0]?.condition?.endsWith("...")).toBe(false)
    expect(head[1]?.rules[0]?.condition?.endsWith("...")).toBe(true)
    expect(explained(base, head)).toEqual({
      "Shelter.release": [{ kind: "field", from: "Shelter.cats", to: "Shelter.storedCats" }],
    })
  })

  it.each([
    ["both sides are cut", "ready && ".repeat(20)],
    ["only the base is cut", `${"ready && ".repeat(9)}ok && `],
  ])(
    "refuses a rule the shorter name leaves the head's tail of unread where %s",
    (_label, middle) => {
      const base = [
        before,
        guarded("Shelter.release", `this.storedCats.length > 0 && ${middle}x > 4`),
      ]
      const head = [after, guarded("Shelter.release", `this.cats.length > 0 && ${middle}x > 400`)]

      expect(base[1]?.rules[0]?.condition?.endsWith("...")).toBe(true)
      expect(explained(base, head)["Shelter.release"]).toEqual([])
    },
  )

  it.each([
    [
      "another member still reads the old name",
      [before, guarded("Shelter.count", "this.storedCats > 0")],
      [after, guarded("Shelter.count", "this.storedCats > 0")],
    ],
    [
      "another member already read the new name",
      [before, guarded("Shelter.count", "this.cats > 0")],
      [after, guarded("Shelter.count", "this.cats > 0")],
    ],
    ["a member Symbol has the new name", [before], [after, guarded("Shelter.cats", "ready")]],
    [
      "the class's own initializers still read the old name",
      [
        declared("Shelter", {
          kind: "class",
          fields: [field("storedCats")],
          calls: [call({ target: "this.storedCats.at" })],
        }),
      ],
      [
        declared("Shelter", {
          kind: "class",
          fields: [field("cats")],
          calls: [call({ target: "this.storedCats.at" })],
        }),
      ],
    ],
    [
      "the class declares both names on both sides",
      [classOf("Shelter", field("cats"), field("storedCats"))],
      [classOf("Shelter", field("cats"), field("storedCats"))],
    ],
    [
      "the class still declares the old name",
      [before],
      [classOf("Shelter", field("cats"), field("storedCats"))],
    ],
    [
      "the class does not declare the new name, which it inherits",
      [before],
      [classOf("Shelter", field("adopted"))],
    ],
    [
      "the declaration changed beside the name",
      [before],
      [classOf("Shelter", field("cats", "private cats: Cat[] = []"))],
    ],
    [
      "the class declares the new name static",
      [before],
      [classOf("Shelter", { name: "cats", text: "static cats: string[] = []", static: true })],
    ],
    ["the base names no field, as a document written before them", [classOf("Shelter")], [after]],
  ])("refuses the rename where %s", (_label, baseExtra, headExtra) => {
    const base = [...baseExtra, guarded("Shelter.release", "this.storedCats.length === 0")]
    const head = [...headExtra, guarded("Shelter.release", "this.cats.length === 0")]

    expect(explained(base, head)["Shelter.release"]).toEqual([])
  })

  it.each([
    ["the rule also changed", ["this.storedCats.length === 0"], ["this.cats.length > 0"]],
    [
      "the name is read off another object",
      ["shelter.storedCats.length === 0"],
      ["shelter.cats.length === 0"],
    ],
    [
      "a rule was added beside the rename",
      ["this.storedCats.length === 0"],
      ["this.cats.length === 0", "ready"],
    ],
    [
      "the name sits in a regular expression too",
      ["/this.storedCats/.test(this.storedCats)"],
      ["/this.cats/.test(this.cats)"],
    ],
  ])("accounts for nothing in a member where %s", (_label, was, is) => {
    const adopting = (name: string) => guarded("Shelter.adopt", `this.${name}.includes(name)`)
    const base = [before, adopting("storedCats"), guarded("Shelter.release", ...was)]
    const head = [after, adopting("cats"), guarded("Shelter.release", ...is)]

    expect(explained(base, head)).toEqual({
      "Shelter.adopt": [FIELD_RENAMED],
      "Shelter.release": [],
    })
  })

  it.each([
    [
      "a guard became a branch",
      rule({ type: "guard", condition: "this.storedCats.length === 0" }),
      rule({ type: "branch", condition: "this.cats.length === 0" }),
    ],
    [
      "a for loop became a while loop",
      rule({ type: "loop", loopKind: "for", condition: "this.storedCats.length > 0" }),
      rule({ type: "loop", loopKind: "while", condition: "this.cats.length > 0" }),
    ],
  ])("accounts for nothing where %s", (_label, was, is) => {
    const base = [before, declared("Shelter.release", { rules: [was] })]
    const head = [after, declared("Shelter.release", { rules: [is] })]

    expect(explained(base, head)["Shelter.release"]).toEqual([])
  })

  it.each([
    [
      "two fields traded names",
      [classOf("Shelter", field("adopted"), field("storedCats"))],
      [classOf("Shelter", field("adopted"), field("storedCats"))],
      ["this.storedCats.length === this.adopted.length"],
      ["this.adopted.length === this.storedCats.length"],
    ],
    [
      "one field was split into two",
      [before],
      [classOf("Shelter", field("cats"), field("pets"))],
      ["this.storedCats.length === 0", "this.storedCats.length > 9"],
      ["this.cats.length === 0", "this.pets.length > 9"],
    ],
    [
      "two fields were merged into one",
      [classOf("Shelter", field("storedCats"), field("strays"))],
      [after],
      ["this.storedCats.length === 0", "this.strays.length > 9"],
      ["this.cats.length === 0", "this.cats.length > 9"],
    ],
    [
      "another member lines the old name up with a name the class kept",
      [classOf("Shelter", field("pets"), field("storedCats"))],
      [classOf("Shelter", field("cats"), field("pets"))],
      ["this.storedCats.length === 0", "this.storedCats.length > 9"],
      ["this.cats.length === 0", "this.pets.length > 9"],
    ],
  ])("refuses every rename where %s", (_label, baseClass, headClass, was, is) => {
    const members = (conditions: string[]) =>
      conditions.map((condition, index) => guarded(`Shelter.m${index}`, condition))
    const base = [...baseClass, ...members(was)]
    const head = [...headClass, ...members(is)]

    expect(Object.values(explained(base, head)).flat()).toEqual([])
  })

  it.each([
    [
      "a method moved to a class the diff did not pair",
      "Haven.release",
      classOf("Haven", field("cats")),
    ],
    ["an instance method became static", "Shelter::release", after],
  ])("reads no field rename where %s", (_label, moved, headClass) => {
    const base = [before, guarded("Shelter.release", "this.storedCats.length === 0")]
    const head = [headClass, guarded(moved, "this.cats.length === 0")]

    expect(explained(base, head, [["Shelter.release", moved]])).toEqual({ [moved]: [] })
  })
})

describe("renameReader — a Symbol the matcher paired under another name", () => {
  it("reads a renamed method as a member of this in the class's members", () => {
    const base = [
      before,
      guarded("Shelter.adopt", "this.release(name)"),
      guarded("Shelter.release", "ready"),
    ]
    const head = [
      before,
      guarded("Shelter.adopt", "this.free(name)"),
      guarded("Shelter.free", "ready"),
    ]

    expect(explained(base, head, [["Shelter.release", "Shelter.free"]])).toEqual({
      "Shelter.adopt": [{ kind: "symbol", from: "Shelter.release", to: "Shelter.free" }],
    })
  })

  const countAll = guarded("countAll", "list.length > 10")
  const countCats = guarded("countCats", "list.length > 10")
  const SYMBOL_RENAMED: LogicRename = { kind: "symbol", from: "countAll", to: "countCats" }

  /** The shelter's `release`, guarded by `condition` and calling `counter`, resolved to `resolved`. */
  function releasing(
    counter: string,
    condition: string,
    resolved: string | null,
    overrides: Omit<Partial<IRSymbol>, "id" | "name" | "source"> = {},
  ): IRSymbol {
    return declared("Shelter.release", {
      rules: [rule({ type: "guard", condition })],
      calls: [call({ target: counter, resolved })],
      ...overrides,
    })
  }

  it("reads a renamed function by its bare name in its file, with a field renamed beside it", () => {
    const base = [
      before,
      countAll,
      releasing("countAll", "countAll(this.storedCats) > 0", countAll.id),
    ]
    const head = [
      after,
      countCats,
      releasing("countCats", "countCats(this.cats) > 0", countCats.id),
    ]

    expect(explained(base, head, [["countAll", "countCats"]])).toEqual({
      "Shelter.release": [FIELD_RENAMED, SYMBOL_RENAMED],
    })
  })

  it("rewrites the middleware a Symbol names", () => {
    const base = [
      countAll,
      releasing("countAll", "countAll(cats) > 0", countAll.id, { middleware: ["countAll"] }),
    ]
    const head = [
      countCats,
      releasing("countCats", "countCats(cats) > 0", countCats.id, { middleware: ["countCats"] }),
    ]

    expect(explained(base, head, [["countAll", "countCats"]])).toEqual({
      "Shelter.release": [SYMBOL_RENAMED],
    })
  })

  const counter = sig({ inputs: [{ name: "countAll", type: "Counter" }] })

  it.each([
    [
      "the pair reads it without calling it",
      releasing("check", "list.map(countAll).length > 0", null),
      releasing("check", "list.map(countCats).length > 0", null),
    ],
    [
      "a parameter of the pair is named for it",
      releasing("countAll", "countAll(cats) > 0", idOf("countAll"), { signature: counter }),
      releasing("countCats", "countCats(cats) > 0", idOf("countCats"), { signature: counter }),
    ],
    [
      "a local of the pair, whose call resolves elsewhere, is named for it",
      declared("Shelter.release", {
        rules: [rule({ type: "guard", condition: "countAll(cats) > 0" })],
        calls: [
          call({ target: "countAll", resolved: null }),
          call({ target: "countAll", resolved: idOf("countAll") }),
        ],
      }),
      releasing("countCats", "countCats(cats) > 0", idOf("countCats")),
    ],
  ])("refuses a renamed function of its file where %s", (_label, was, is) => {
    const base = [countAll, was]
    const head = [countCats, is]

    expect(explained(base, head, [["countAll", "countCats"]])["Shelter.release"]).toEqual([])
  })

  it.each([
    [
      "with a call resolved to it on both sides",
      (id: string): string | null => id,
      [SYMBOL_RENAMED],
    ],
    ["with no call resolved to it", (): string | null => null, []],
    [
      "with the head's call resolved to another Symbol",
      (): string | null => idOf("countDogs", "src/count.ts"),
      [],
    ],
  ])(
    "reads a renamed function by its bare name in another file %s",
    (_label, resolve, expected) => {
      const callee = {
        base: declared("countAll", { rules: countAll.rules }, "src/count.ts"),
        head: declared("countCats", { rules: countCats.rules }, "src/count.ts"),
      }
      const callerOf = (named: IRSymbol, resolved: string | null) =>
        declared(
          "release",
          {
            rules: [rule({ type: "guard", condition: `${named.name}(cats) > 0` })],
            calls: [call({ target: named.name, resolved })],
          },
          "src/release.ts",
        )
      const caller: SymbolPair = {
        base: callerOf(callee.base, callee.base.id),
        head: callerOf(callee.head, resolve(callee.head.id)),
        rationale: "id-match",
      }
      const { logicRenames } = renameReader(
        [callee.base, caller.base],
        [callee.head, caller.head],
        [{ ...callee, rationale: "name-signature" }, caller],
      )

      expect(logicRenames(caller)).toEqual(expected)
    },
  )
})

describe("renameReader — a renamed Symbol called as a member", () => {
  const RENAMED: LogicRename = { kind: "symbol", from: "Repo.find", to: "Repo.load" }
  const repoWith = (name: string) => [classOf("Repo"), guarded(`Repo.${name}`, "id === 0")]

  /** A function whose one guard is `condition` and whose calls are `calls`, by target and Symbol. */
  function calling(
    condition: string,
    calls: ReadonlyArray<readonly [string, string | null]>,
  ): IRSymbol {
    return declared("show", {
      rules: [rule({ type: "guard", condition })],
      calls: calls.map(([target, resolved]) => call({ target, resolved })),
    })
  }
  const explainedOf = (was: IRSymbol, is: IRSymbol) =>
    explained([...repoWith("find"), was], [...repoWith("load"), is], [["Repo.find", "Repo.load"]])

  it.each([
    ["a value", "repo.find(id) === null", "repo.load(id) === null"],
    ["a path to its class", "Repo::find(id)?", "Repo::load(id)?"],
  ])("reads the method where it is called on %s", (_label, was, is) => {
    expect(
      explainedOf(
        calling(was, [["repo.find", idOf("Repo.find")]]),
        calling(is, [["repo.load", idOf("Repo.load")]]),
      ),
    ).toEqual({ show: [RENAMED] })
  })

  it("reads a function called through its module", () => {
    const found = [
      guarded("count", "id === 0"),
      calling("db::count()?", [["db.count", idOf("count")]]),
    ]
    const loaded = [
      guarded("total", "id === 0"),
      calling("db::total()?", [["db.total", idOf("total")]]),
    ]

    expect(explained(found, loaded, [["count", "total"]])).toEqual({
      show: [{ kind: "symbol", from: "count", to: "total" }],
    })
  })

  it.each<
    [string, readonly [string, string | null] | null, readonly [string, string | null] | null]
  >([
    ["the base calls another method of the old name", ["list.find", null], null],
    ["the head calls another method of the new name", null, ["cache.load", null]],
  ])("accounts for nothing where %s", (_label, besideWas, besideIs) => {
    const was = calling("repo.find(id) === null", [
      ["repo.find", idOf("Repo.find")],
      ...(besideWas === null ? [] : [besideWas]),
    ])
    const is = calling("repo.load(id) === null", [
      ["repo.load", idOf("Repo.load")],
      ...(besideIs === null ? [] : [besideIs]),
    ])

    expect(explainedOf(was, is)).toEqual({ show: [] })
  })

  it("accounts for nothing where the name is read without a call", () => {
    const called = (name: string) => [[`repo.${name}`, idOf(`Repo.${name}`)]] as const

    expect(
      explainedOf(
        calling("ids.some(repo.find)", called("find")),
        calling("ids.some(repo.load)", called("load")),
      ),
    ).toEqual({ show: [] })
  })
})

describe("renameReader — what a method reads off a receiver it names", () => {
  const receiving = (receiverName: string, condition: string, receiver = "pointer") =>
    declared("Store.close", {
      signature: { ...sig(), receiver, receiverName },
      rules: [rule({ type: "guard", condition })],
    })
  const storeOf = (name: string) =>
    declared("Store", {
      kind: "class",
      dropped: true,
      dropReason: "pure DTO",
      shape: [{ name, text: `${name} sync.Mutex` }],
    })

  it("reads a field a data model declares under its new name, the receiver renamed with it", () => {
    expect(
      explained(
        [storeOf("mu"), receiving("s", "s.mu.TryLock()")],
        [storeOf("lock"), receiving("st", "st.lock.TryLock()")],
      ),
    ).toEqual({
      "Store.close": [
        { kind: "field", from: "Store.mu", to: "Store.lock" },
        { kind: "parameter", from: "s", to: "st" },
      ],
    })
  })

  it("takes a receiver renamed for no rename where the method takes it another way too", () => {
    expect(
      explained(
        [storeOf("mu"), receiving("s", "s.n == 0")],
        [storeOf("mu"), receiving("st", "st.n == 0", "value")],
      ),
    ).toEqual({ "Store.close": [] })
  })
})

describe("renameReader — a parameter renamed in its Symbol", () => {
  const counted = (name: string, type: string, condition: string) =>
    declared("countCats", {
      signature: sig({ inputs: [{ name, type }] }),
      rules: [rule({ type: "guard", condition })],
    })

  it("takes a callback for the same type whatever its own parameters are called", () => {
    const calling = (name: string, inner: string) =>
      declared("each", {
        signature: sig({
          inputs: [{ name, type: `(${inner}: Cat) => void` }],
          positionalTypes: [{ type: `(${inner}: Cat) => void`, positional: "(#1.0: Cat) => void" }],
        }),
        rules: [rule({ type: "guard", condition: `${name} === noop` })],
      })

    expect(explained([calling("cb", "x")], [calling("visit", "cat")])).toEqual({
      each: [{ kind: "parameter", from: "cb", to: "visit" }],
    })
  })

  it("reads the parameter by its bare name", () => {
    const base = [counted("list", "string[]", "list.length > MAX")]
    const head = [counted("cats", "string[]", "cats.length > MAX")]

    expect(explained(base, head)).toEqual({
      countCats: [{ kind: "parameter", from: "list", to: "cats" }],
    })
  })

  it.each([
    [
      "its type changed too",
      counted("list", "string[]", "list.length > MAX"),
      counted("cats", "Cat[]", "cats.length > MAX"),
    ],
    [
      "only a shorthand property reads it",
      counted("list", "string[]", "check({ list })"),
      counted("cats", "string[]", "check({ cats })"),
    ],
    [
      "a shorthand property beside another read would change its key",
      counted("list", "string[]", "check({ list }) && list.length > 0"),
      counted("cats", "string[]", "check({ cats }) && cats.length > 0"),
    ],
    [
      "the base already read the new name",
      counted("list", "string[]", "list.length > cats"),
      counted("cats", "string[]", "cats.length > cats"),
    ],
    [
      "a regular expression beside it changed",
      counted("admin", "string", "/^admin-/.test(admin)"),
      counted("owner", "string", "/^owner-/.test(owner)"),
    ],
  ])("accounts for nothing where %s", (_label, base, head) => {
    expect(explained([base], [head])).toEqual({ countCats: [] })
  })
})
