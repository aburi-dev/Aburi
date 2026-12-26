import {
  component,
  fp,
  guardedBody,
  makeIR,
  type PublicNameOverrides,
  publicModule,
} from "@aburi/test-support"
import type {
  IR,
  Symbol as IRSymbol,
  PublicModule,
  PublicNameChange,
  SymbolKind,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { DiffInput } from "../src"
import { diffSchemaViolations } from "./diff-schema"
import { diffOf, fn, withSkipped } from "./helpers"

const ENTRY = "src/index.ts"

interface Published {
  readonly symbols?: readonly IRSymbol[]
  readonly modules?: readonly PublicModule[]
  readonly publicApi?: readonly string[]
  /** Files the side found and could not parse. */
  readonly skipped?: readonly string[]
}

function documentOf({ symbols = [], modules, publicApi, skipped = [] }: Published): IR {
  const ir = makeIR({
    symbols: [...symbols],
    components: [
      component({
        id: "lib",
        name: "lib",
        publicApi: [...(publicApi ?? modules?.map(({ file }) => file) ?? [])],
        ...(modules === undefined ? {} : { publicModules: [...modules] }),
      }),
    ],
  })
  return withSkipped(
    ir,
    skipped.map((path) => ({ path, reason: "parse-failed" })),
  )
}

function changesOf(
  base: Published,
  head: Published,
  extras: Partial<DiffInput> = {},
): PublicNameChange[] {
  const diff = diffOf(documentOf(base), documentOf(head), extras)
  expect(diffSchemaViolations(diff)).toEqual([])
  return diff.components.changed.flatMap(({ delta }) => delta.publicNames ?? [])
}

const spelled = ({ file, baseFile, before, after, newSymbols, unread }: PublicNameChange): string =>
  [
    baseFile === undefined ? file : `${baseFile} => ${file}`,
    before === undefined ? "gained" : after === undefined ? "lost" : "led elsewhere",
    (after ?? before)?.name,
    ...(newSymbols === true ? ["with its Symbol"] : []),
    ...(unread === undefined ? [] : [`unread ${unread.join(", ")}`]),
  ].join(" ")

const SAVE = fn("src/db.ts", "save", "save")
const LOAD = fn("src/db.ts", "load", "load")
const OTHER_SAVE = fn("src/other.ts", "save", "other")
const SYMBOLS = [SAVE, LOAD, OTHER_SAVE]

const to = (symbol: IRSymbol, name = symbol.name): PublicNameOverrides => ({
  name,
  symbols: [symbol.id],
})
const entry = (...names: (string | PublicNameOverrides)[]) => [publicModule(ENTRY, ...names)]

/** Both sides hold the same Symbols, and only what the entry exports moves. */
const exporting = (
  before: (string | PublicNameOverrides)[],
  after: (string | PublicNameOverrides)[],
) =>
  changesOf(
    { symbols: SYMBOLS, modules: entry(...before) },
    { symbols: SYMBOLS, modules: entry(...after) },
  )

describe("buildDiff — the names an entry point exports", () => {
  it.each<[string, (string | PublicNameOverrides)[], (string | PublicNameOverrides)[], string[]]>([
    ["one lost", [to(LOAD), to(SAVE)], [to(SAVE)], ["src/index.ts lost load"]],
    ["one gained", [to(SAVE)], [to(LOAD), to(SAVE)], ["src/index.ts gained load"]],
    [
      "one given another name, as the one lost and the other gained",
      [to(LOAD)],
      [to(LOAD, "read")],
      ["src/index.ts lost load", "src/index.ts gained read"],
    ],
    [
      "one pointed at another Symbol",
      [to(SAVE)],
      [to(OTHER_SAVE)],
      ["src/index.ts led elsewhere save"],
    ],
    [
      "one exported as a type alone",
      [to(SAVE)],
      [{ ...to(SAVE), typeOnly: true }],
      ["src/index.ts led elsewhere save"],
    ],
    [
      "one taken from another package",
      [{ name: "z", package: "zod" }],
      [{ name: "z", package: "zod/mini" }],
      ["src/index.ts led elsewhere z"],
    ],
    [
      "another export of the package under the same name",
      [{ name: "z", package: "zod" }],
      [{ name: "z", package: "zod", member: "core" }],
      ["src/index.ts led elsewhere z"],
    ],
    [
      "the star export of a package, by the package",
      [{ name: "*", package: "ws" }],
      [{ name: "*", package: "undici" }],
      ["src/index.ts gained *", "src/index.ts lost *"],
    ],
    [
      "the star export of a package, given as types alone",
      [{ name: "*", package: "ws" }],
      [{ name: "*", package: "ws", typeOnly: true }],
      ["src/index.ts led elsewhere *"],
    ],
    [
      "the star that takes the place of a package's name alone, the name still reached",
      [{ name: "z", package: "zod" }],
      [{ name: "*", package: "zod" }],
      ["src/index.ts gained *"],
    ],
    [
      "the star a package's name takes the place of alone",
      [{ name: "*", package: "zod" }],
      [{ name: "z", package: "zod" }],
      ["src/index.ts lost *"],
    ],
    [
      "each name a package's star does not pass on as it was",
      [
        { name: "a", package: "zod", member: "b" },
        { name: "default", package: "zod" },
        { name: "z", package: "zod" },
      ],
      [{ name: "*", package: "zod", typeOnly: true }],
      [
        "src/index.ts gained *",
        "src/index.ts lost a",
        "src/index.ts lost default",
        "src/index.ts lost z",
      ],
    ],
    ["none, in an entry nothing changed in", [to(SAVE)], [to(SAVE)], []],
    ["none, where one side cannot say where a name leads", ["save"], [to(SAVE)], []],
  ])("reports %s", (_label, before, after, expected) => {
    expect(exporting(before, after).map(spelled)).toEqual(expected)
  })

  // `typeOnly` says that a name leaves a value out, so none is written on one that leads to a type.
  it.each<[string, [SymbolKind, typeOnly?: true], [SymbolKind, typeOnly?: true], string[]]>([
    ["a class exported as a type alone", ["class"], ["class", true], ["Options"]],
    ["an interface, exported as a type, made a class", ["interface"], ["class", true], []],
    ["a class, exported as a type, made a type alias", ["class", true], ["type"], []],
  ])("reads %s by what an importer may use", (_label, before, after, expected) => {
    const side = ([kind, typeOnly]: [SymbolKind, true?]): Published => {
      const options = { ...fn("src/o.ts", "Options", "o"), kind }
      const name = typeOnly === undefined ? to(options) : { ...to(options), typeOnly }
      return { symbols: [options], modules: entry(name) }
    }
    expect(changesOf(side(before), side(after)).map(({ after }) => after?.name)).toEqual(expected)
  })

  it("carries both ends of a name that leads elsewhere", () => {
    expect(exporting([to(SAVE)], [to(OTHER_SAVE)])).toEqual([
      {
        file: ENTRY,
        before: { name: "save", symbols: [SAVE.id] },
        after: { name: "save", symbols: [OTHER_SAVE.id] },
      },
    ])
  })

  it("counts the Component as changed, though none of its own fields moved", () => {
    const side = (...names: PublicNameOverrides[]) =>
      documentOf({ symbols: SYMBOLS, modules: entry(...names) })
    const diff = diffOf(side(to(LOAD), to(SAVE)), side(to(SAVE)))
    expect(diff.summary.componentsChanged).toBe(1)
    expect(diff.components.changed[0]?.delta).toMatchObject({
      rootsChanged: false,
      publicApiChanged: false,
      frameworksChanged: false,
    })
  })

  it("reports each name of an entry point that is gone, the only one of its Component", () => {
    const changes = changesOf(
      { symbols: SYMBOLS, modules: entry(to(LOAD), to(SAVE)) },
      { symbols: SYMBOLS, modules: [], publicApi: [ENTRY] },
    )
    expect(changes.map(spelled)).toEqual(["src/index.ts lost load", "src/index.ts lost save"])
  })

  it("compares nothing where a side records no public modules", () => {
    const [recorded, silent] = [
      { modules: entry("save"), publicApi: [ENTRY] },
      { publicApi: [ENTRY] },
    ]
    expect(changesOf(recorded, silent)).toEqual([])
    expect(changesOf(silent, recorded)).toEqual([])
  })

  it("reads a Symbol the diff paired as one Symbol, wherever it moved", () => {
    const rules = guardedBody("a > 0")
    const [stayed, moved] = ["src/db.ts", "src/store.ts"].map((file) =>
      fn(file, "save", "save", { rules }),
    ) as [IRSymbol, IRSymbol]
    expect(
      changesOf(
        { symbols: [stayed], modules: entry(to(stayed)) },
        { symbols: [moved], modules: entry(to(moved)) },
      ),
    ).toEqual([])
  })

  it("tells a name gained with its Symbol from one given to a Symbol the base held", () => {
    const fresh = fn("src/fresh.ts", "fresh", "fresh")
    const changes = changesOf(
      { symbols: SYMBOLS, modules: entry(to(SAVE)) },
      { symbols: [...SYMBOLS, fresh], modules: entry(to(fresh), to(LOAD), to(SAVE)) },
    )
    expect(changes.map(spelled)).toEqual([
      "src/index.ts gained fresh with its Symbol",
      "src/index.ts gained load",
    ])
  })
})

describe("buildDiff — entry points of either side that no path pairs", () => {
  const at = (file: string, ...names: PublicNameOverrides[]) => publicModule(file, ...names)
  const byDefault = (symbol: IRSymbol) => to(symbol, "default")
  const published = (...modules: PublicModule[]): Published => ({ symbols: SYMBOLS, modules })

  it.each<[string, PublicModule[], PublicModule[], string[]]>([
    [
      "the one of two under a name that leads elsewhere",
      [at("src/a.ts", byDefault(SAVE)), at("src/b.ts", byDefault(LOAD))],
      [at("lib/a.ts", byDefault(OTHER_SAVE)), at("lib/b.ts", byDefault(SAVE))],
      ["src/b.ts => lib/a.ts led elsewhere default"],
    ],
    [
      "the one of two under a name that is gone",
      [at("src/a.ts", byDefault(SAVE)), at("src/b.ts", byDefault(LOAD))],
      [at("lib/a.ts", byDefault(SAVE)), at("lib/b.ts")],
      ["src/b.ts lost default"],
    ],
    [
      "nothing, where their order alone changed",
      [at("src/a.ts", byDefault(SAVE)), at("src/b.ts", byDefault(LOAD))],
      [at("lib/a.ts", byDefault(LOAD)), at("lib/b.ts", byDefault(SAVE))],
      [],
    ],
  ])("reports %s", (_label, before, after, expected) => {
    expect(changesOf(published(...before), published(...after)).map(spelled)).toEqual(expected)
  })
})

describe("buildDiff — an entry point that moved", () => {
  const main = (...names: PublicNameOverrides[]) => publicModule("src/main.ts", ...names)

  it("is compared with the file git says it was renamed to", () => {
    const changes = changesOf(
      { symbols: SYMBOLS, modules: [...entry(to(LOAD), to(SAVE)), publicModule("src/z.ts", "z")] },
      { symbols: SYMBOLS, modules: [main(to(SAVE)), publicModule("src/y.ts", "y")] },
      { gitRenames: new Map([[ENTRY, "src/main.ts"]]) },
    )
    expect(changes.map(spelled)).toEqual([
      "src/index.ts => src/main.ts lost load",
      "src/z.ts => src/y.ts gained y",
      "src/z.ts => src/y.ts lost z",
    ])
  })

  it("is compared with the only entry point the other side has left", () => {
    const changes = changesOf(
      { symbols: SYMBOLS, modules: entry(to(LOAD), to(SAVE)) },
      { symbols: SYMBOLS, modules: [main(to(SAVE))] },
    )
    expect(changes.map(spelled)).toEqual(["src/index.ts => src/main.ts lost load"])
  })

  it("loses only what no other entry point left over exports", () => {
    const changes = changesOf(
      { symbols: SYMBOLS, modules: entry(to(LOAD), to(SAVE)) },
      { symbols: SYMBOLS, modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts")] },
    )
    expect(changes.map(spelled)).toEqual(["src/index.ts lost load"])
  })
})

describe("buildDiff — a module exported whole under a name", () => {
  const whole = (file: string): PublicNameOverrides => ({ name: "db", file, member: "*" })
  const published = (file: string, ...names: PublicNameOverrides[]): Published => ({
    symbols: SYMBOLS,
    publicApi: [ENTRY],
    modules: [publicModule(file, ...names), ...entry(whole(file))].sort((a, b) =>
      a.file < b.file ? -1 : 1,
    ),
  })

  it("is compared name by name", () => {
    const changes = changesOf(
      published("src/db.ts", to(LOAD), to(SAVE)),
      published("src/db.ts", to(SAVE)),
    )
    expect(changes.map(spelled)).toEqual(["src/db.ts lost load"])
  })

  it("is compared with the module the name leads to since, and the name says nothing itself", () => {
    const changes = changesOf(
      published("src/db.ts", to(LOAD), to(SAVE)),
      published("src/store.ts", to(SAVE)),
    )
    expect(changes.map(spelled)).toEqual(["src/db.ts => src/store.ts lost load"])
  })

  it("is an entry point as well where a glob makes it one, whatever names it whole", () => {
    const self = publicModule(
      "src/foo.ts",
      { name: "Foo", file: "src/foo.ts", member: "*" },
      to(LOAD),
    )
    const changes = changesOf(
      { symbols: SYMBOLS, publicApi: ["src/*.ts"], modules: [self, ...entry()] },
      { symbols: SYMBOLS, publicApi: ["src/*.ts"], modules: entry() },
    )
    expect(changes.map(spelled)).toEqual(["src/foo.ts lost Foo", "src/foo.ts lost load"])
  })

  it.each<[string, IRSymbol, string]>([
    [
      "its Symbols, where the base holds none",
      fn("src/fresh.ts", "fresh", "fresh"),
      " with its Symbol",
    ],
    ["the name alone, where the base holds one", SAVE, ""],
  ])("is gained with %s", (_label, member, said) => {
    const changes = changesOf(
      { symbols: SYMBOLS, modules: entry() },
      {
        symbols: [...SYMBOLS.filter(({ id }) => id !== member.id), member],
        publicApi: [ENTRY],
        modules: [publicModule("src/fresh.ts", to(member)), ...entry(whole("src/fresh.ts"))],
      },
    )
    expect(changes.map(spelled)).toEqual([`src/index.ts gained db${said}`])
  })

  it("is not listed name by name where the name that led to it is gone", () => {
    const changes = changesOf(published("src/db.ts", to(LOAD), to(SAVE)), {
      symbols: SYMBOLS,
      modules: entry(),
    })
    expect(changes.map(spelled)).toEqual(["src/index.ts lost db"])
  })
})

describe("buildDiff — a name that may come through a file a side did not read", () => {
  const star = { name: "*", file: "src/db.ts" }

  it.each<[string, Published, Published, string[]]>([
    [
      "lost to a star export the head could not follow",
      { symbols: [LOAD, SAVE], modules: entry(to(LOAD), to(SAVE)) },
      { modules: entry(star), skipped: ["src/db.ts"] },
      [
        "src/index.ts gained * unread src/db.ts",
        "src/index.ts lost load unread src/db.ts",
        "src/index.ts lost save unread src/db.ts",
      ],
    ],
    [
      "gained over one the base could not",
      { modules: entry(star), skipped: ["src/db.ts"] },
      { symbols: [SAVE], modules: entry(to(SAVE)) },
      ["src/index.ts lost * unread src/db.ts", "src/index.ts gained save unread src/db.ts"],
    ],
    [
      "led by name to the file itself",
      { symbols: [SAVE], modules: entry(to(SAVE)) },
      { modules: entry({ name: "save", file: "src/db.ts" }), skipped: ["src/db.ts"] },
      ["src/index.ts led elsewhere save unread src/db.ts"],
    ],
    [
      "lost with an entry point the head could not read",
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts", to(LOAD))],
      },
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE))],
        publicApi: ["src/a.ts", "src/b.ts"],
        skipped: ["src/b.ts"],
      },
      ["src/b.ts lost load unread src/b.ts"],
    ],
    [
      "lost with an entry point the head could not read, beside one it added",
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts", to(LOAD))],
      },
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/c.ts", to(OTHER_SAVE))],
        publicApi: ["src/a.ts", "src/b.ts", "src/c.ts"],
        skipped: ["src/b.ts"],
      },
      ["src/b.ts lost load unread src/b.ts", "src/c.ts gained save"],
    ],
    [
      "lost where the head's one new entry point is one it could not read",
      { symbols: SYMBOLS, modules: entry(to(LOAD)), publicApi: ["src/*.ts"] },
      { symbols: SYMBOLS, modules: [], publicApi: ["src/*.ts"], skipped: ["src/main.ts"] },
      ["src/index.ts lost load unread src/main.ts"],
    ],
    [
      "lost where built output named as its module is has no source the scan found",
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts", to(LOAD))],
      },
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE))],
        publicApi: ["src/a.ts", "dist/b.d.mts"],
      },
      ["src/b.ts lost load unread dist/b.d.mts"],
    ],
  ])("says so for one %s", (_label, base, head, expected) => {
    expect(changesOf(base, head).map(spelled)).toEqual(expected)
  })

  it.each<[string, Published, Published, string[]]>([
    [
      "lost beside a file it never came through",
      { symbols: SYMBOLS, modules: entry(to(LOAD), to(SAVE)) },
      { symbols: SYMBOLS, modules: entry(to(SAVE)), skipped: ["src/view.ts"] },
      ["src/index.ts lost load"],
    ],
    [
      "lost beside new built output that is named otherwise",
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts", to(LOAD))],
      },
      {
        symbols: SYMBOLS,
        modules: [publicModule("src/a.ts", to(SAVE))],
        publicApi: ["src/a.ts", "dist/cli.js"],
      },
      ["src/b.ts lost load"],
    ],
    [
      "the base itself exported by name from a file it did not read",
      { modules: entry({ name: "save", file: "src/db.ts" }), skipped: ["src/db.ts"] },
      { symbols: SYMBOLS, modules: entry() },
      ["src/index.ts lost save"],
    ],
  ])("does not say so of one %s", (_label, base, head, expected) => {
    expect(changesOf(base, head).map(spelled)).toEqual(expected)
  })
})

it("orders the changes by file, then by name", () => {
  const changes = changesOf(
    { symbols: SYMBOLS, modules: [publicModule("src/a.ts", to(SAVE)), publicModule("src/b.ts")] },
    {
      symbols: [...SYMBOLS, fn("src/new.ts", "alpha", "alpha", { fingerprint: fp("alpha") })],
      modules: [
        publicModule("src/a.ts", to(LOAD), to(OTHER_SAVE, "zeta")),
        publicModule("src/b.ts", to(LOAD)),
      ],
    },
  )
  expect(changes.map(spelled)).toEqual([
    "src/a.ts gained load",
    "src/a.ts lost save",
    "src/a.ts gained zeta",
    "src/b.ts gained load",
  ])
})
