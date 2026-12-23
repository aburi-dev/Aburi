import {
  added,
  changed,
  decorator,
  makeDiff,
  makeSymbol,
  movedChanged,
  removed,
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

describe("an API change no code outside its module can reach", () => {
  it.each([
    ["a private member", lookup],
    ["an unexported function", joinParts],
    ["a public member of an unexported class", put],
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
    expect(sectionsOf(md, "joinParts")).toEqual(["🔩 Internal API changes", "🔀 Moved + Changed"])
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
      "a member whose class is exported no more",
      [
        changed(symbolAt("src/cache.ts", "Store", 30, { kind: "class" }), API, {
          visibility: "internal",
        }),
        changed(put, API),
      ],
      [cache, store, put],
      "Store.put",
    ],
    [
      "a member of a class of another name before",
      [
        movedChanged(symbolAt("src/cache.ts", "Shelf", 30, { kind: "class" }), store, {
          logicChanged: true,
        }),
        movedChanged(symbolAt("src/cache.ts", "Shelf.put", 31, { kind: "method" }), put, API),
      ],
      [cache, store, put],
      "Store.put",
    ],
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
      [changed(put, API)],
      [joinParts, store, put],
      "Store.put",
    ],
  ])("stays among the API changes, for %s", (_, symbols, head, name) => {
    expect(sectionsOf(project(symbols, head), name)[0]).toBe("⚠ API changes")
  })

  it("does so without the head's Symbols, which say what a module exports", () => {
    const md = projectDiff(makeDiff({ symbols: [changed(joinParts, API)] }))
    expect(sectionsOf(md, "joinParts")).toEqual(["⚠ API changes"])
  })

  it("reads the base's classes from the diff: one the head added stands for none of them", () => {
    const base = symbolAt("src/cache.ts", "Shelf.put", 31, { kind: "method" })
    const md = project(
      [
        removed(symbolAt("src/cache.ts", "Shelf", 30, { visibility: "internal" })),
        added(store),
        movedChanged(base, put, API),
      ],
      [cache, store, put],
    )
    expect(sectionsOf(md, "Store.put")[0]).toBe("🔩 Internal API changes")
  })
})
