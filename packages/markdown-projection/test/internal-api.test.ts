import {
  changed,
  decorator,
  languageId,
  makeDiff,
  makeSymbol,
  movedChanged,
  sectionOf,
  symbolAt,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange, SymbolDelta } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, projectDiffAnnotations } from "../src"

const cache = symbolAt("src/cache.ts", "Cache", 1, { kind: "class" })
const lookup = symbolAt("src/cache.ts", "Cache.#lookup", 8, {
  kind: "method",
  visibility: "private",
})
const joinParts = symbolAt("src/cache.ts", "joinParts", 17, { visibility: "internal" })
const store = symbolAt("src/cache.ts", "Store", 30, { kind: "class", visibility: "internal" })
const put = symbolAt("src/cache.ts", "Store.put", 31, { kind: "method" })

const project = (
  symbols: SymbolChange[],
  head: IRSymbol[] = [cache, lookup, joinParts, store, put],
) => projectDiff(makeDiff({ symbols }), { head: { symbols: head, dependencies: [] } })

/** The headings an entry for `name` stands under, or a row that names it. */
function sectionsOf(md: string, name: string): string[] {
  const sections: string[] = []
  let section = ""
  for (const line of md.split("\n")) {
    if (line.startsWith("## ")) section = line.slice("## ".length)
    else if (line.startsWith(`### \`${name}\``) || line.startsWith(`- \`${name}\``)) {
      sections.push(section)
    }
  }
  return sections
}

const API: Partial<SymbolDelta> = { apiChanged: true }

const unexported = (language: string, name: string, visibility: IRSymbol["visibility"]) =>
  symbolAt("src/cache.ts", name, 40, { language: languageId(language), visibility })

describe("an API change no code outside its module can name", () => {
  it.each([
    ["a private member", lookup],
    ["an unexported function", joinParts],
    ["an unexported class", store],
  ])("is an internal one, for %s", (_, symbol) => {
    expect(sectionsOf(project([changed(symbol, API)]), symbol.name)).toEqual([
      "🔩 Internal API changes",
    ])
  })

  it.each<[string, Partial<SymbolDelta>, string]>([
    ["the logic", { logicChanged: true }, "🔧 Logic changes"],
    ["the members", { shapeChanged: true }, "🧬 Type changes"],
    ["the confidence", { confidenceChanged: true }, "🔩 Internal API changes"],
    ["the syntax", { syntaxChanged: true }, "🔩 Internal API changes"],
  ])("is listed by %s where that changed too", (_, flags, section) => {
    const md = project([changed(joinParts, { ...API, ...flags })])
    expect(sectionsOf(md, "joinParts")).toEqual([section])
  })

  it("is written in full there and named among the moves for a pair that moved", () => {
    const md = project([
      movedChanged(
        symbolAt("src/old.ts", "joinParts", 1, { visibility: "internal" }),
        joinParts,
        API,
      ),
    ])
    expect(md.match(/^### `joinParts`/gm)).toHaveLength(1)
    expect(sectionsOf(md, "joinParts")).toEqual(["🔩 Internal API changes", "🔀 Moved + Changed"])
    expect(sectionOf(md, "## 🔀 Moved + Changed").filter((line) => line.startsWith("- "))).toEqual([
      expect.stringMatching(/ · 🔩 Internal API changes$/),
    ])
  })

  it("has one row in the overview for a pair that moved", () => {
    const md = project([
      movedChanged(
        symbolAt("src/old.ts", "joinParts", 1, { visibility: "internal" }),
        joinParts,
        API,
      ),
      changed(cache, API),
      changed(lookup, { logicChanged: true }),
    ])
    expect(sectionOf(md, "## 📋 Overview").filter((line) => line.includes("`joinParts`"))).toEqual([
      expect.stringMatching(/^\| 🔩 \|/),
    ])
  })

  it("is one for a private member of a module that marks no export", () => {
    expect(sectionsOf(project([changed(lookup, API)], [store, lookup]), lookup.name)).toEqual([
      "🔩 Internal API changes",
    ])
  })

  it("follows the logic changes in the overview", () => {
    const md = project([
      changed(joinParts, API),
      changed(cache, API),
      changed(lookup, { logicChanged: true }),
    ])
    const marks = [...md.matchAll(/^\| (\S+) \| `/gm)].map(([, mark]) => mark)
    expect(marks).toEqual(["⚠", "🔧", "🔩"])
  })

  it("is left out of the annotations", () => {
    const diff = makeDiff({ symbols: [changed(joinParts, API), changed(cache, API)] })
    const head = { symbols: [cache, joinParts], dependencies: [] }
    const { annotations } = projectDiffAnnotations(diff, { head })
    expect(annotations.map(({ symbol }) => symbol)).toEqual([cache.id])
  })
})

describe("an API change that may reach other code", () => {
  it.each<[string, SymbolChange[], IRSymbol[], string]>([
    ["an exported Symbol", [changed(cache, API)], [cache], "Cache"],
    [
      "one that is exported no more",
      [changed(symbolAt("src/cache.ts", "joinParts", 17), API, { visibility: "internal" })],
      [cache, joinParts],
      "joinParts",
    ],
    [
      "a public member of an unexported class",
      [changed(put, API)],
      [cache, store, put],
      "Store.put",
    ],
    [
      "a protected member",
      [changed(unexported("ts", "Cache.find", "protected"), API)],
      [cache],
      "Cache.find",
    ],
    ...(
      [
        ["go", "package"],
        ["rs", "internal"],
        ["rs", "private"],
        ["py", "internal"],
        ["py", "private"],
      ] as const
    ).map(([language, visibility]): [string, SymbolChange[], IRSymbol[], string] => [
      `a ${visibility} Symbol of ${language}`,
      [changed(unexported(language, "join", visibility), API)],
      [cache],
      "join",
    ]),
    [
      "a handler its module keeps to itself",
      [
        changed(
          makeSymbol({
            id: "ts:src/cache.ts#GET__health",
            name: "GET__health",
            visibility: "internal",
            extKind: "framework:express:route",
          }),
          API,
        ),
      ],
      [cache],
      "GET__health",
    ],
    [
      "a handler that lost its boundary decorator",
      [
        changed(
          symbolAt("src/cache.ts", "Store.put", 31, {
            kind: "method",
            decorators: [decorator({ name: "Put", boundary: true })],
          }),
          API,
          { decorators: [] },
        ),
      ],
      [cache, store, put],
      "Store.put",
    ],
    [
      "one in a module that marks no export",
      [changed(joinParts, API)],
      [joinParts, store, put],
      "joinParts",
    ],
  ])("stays among the API changes, for %s", (_, symbols, head, name) => {
    expect(sectionsOf(project(symbols, head), name)[0]).toBe("⚠ API changes")
  })

  it("does so without the head's Symbols, which say what a module exports", () => {
    const md = projectDiff(makeDiff({ symbols: [changed(joinParts, API)] }))
    expect(sectionsOf(md, "joinParts")).toEqual(["⚠ API changes"])
  })
})
