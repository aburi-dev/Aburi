import { makeLanguageId } from "@aburi/core"
import {
  added,
  changed,
  effect,
  makeDiff,
  makeIR,
  makeSymbol,
  moved,
  movedChanged,
  removed,
  sliceOf,
  symbolAt,
  withCallsTo,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { Hover, MarkupContent } from "vscode-languageserver-protocol"
import { codeLensesIn, diagnosticsOf, hoverAt, SLICE_MEMBERS_SHOWN } from "../src/serve/answers"
import { ServedDocument } from "../src/serve/document"

const FILE = "src/orders.ts"

function declared(
  name: string,
  startLine: number,
  endLine: number,
  kind: IRSymbol["kind"] = "function",
) {
  const symbol = symbolAt(FILE, name, startLine, { kind })
  return { ...symbol, source: { ...symbol.source, endLine } }
}

const orders = declared("Orders", 1, 20, "class")
const place = { ...declared("Orders.place", 2, 8, "method"), name: "place" }
const cancel = { ...declared("Orders.cancel", 8, 14, "method"), name: "cancel" }

function markdownOf(hover: Hover | null): string {
  return (hover?.contents as MarkupContent | undefined)?.value ?? ""
}

function served(symbols: IRSymbol[], changes: SymbolChange[] = [], slices = [sliceOf(...symbols)]) {
  return new ServedDocument(makeIR({ symbols }), makeDiff({ symbols: changes, slices }))
}

describe("ServedDocument — the Symbol under the cursor", () => {
  const document = served([orders, place, cancel])

  it.each([
    ["the class line", 1, "Orders"],
    ["a method's body", 4, "place"],
    ["the line one method ends and the next starts on", 8, "cancel"],
    ["the class's last line", 20, "Orders"],
  ])("finds the innermost Symbol on %s", (_, line, name) => {
    expect(document.symbolAt(FILE, { line, column: 1 })?.name).toBe(name)
  })

  describe("on a line that holds a class whole", () => {
    const line = "class Svc { run() { return this.go() } go() {} }"
    const svc = declared("Svc", 3, 3, "class")
    const go = declared("Svc.go", 3, 3, "method")
    const run = declared("Svc.run", 3, 3, "method")
    const written = (symbol: IRSymbol, text: string): IRSymbol => {
      const startColumn = line.indexOf(text) + 1
      return {
        ...symbol,
        source: { ...symbol.source, startColumn, endColumn: startColumn + text.length },
      }
    }
    const withoutColumns = served([svc, go, run])
    const withColumns = served([
      written(svc, line),
      written(go, "go() {}"),
      written(run, "run() { return this.go() }"),
    ])

    it.each([
      ["a method, without columns", withoutColumns, "this.go", "Svc.go"],
      ["the class's name, without columns", withoutColumns, "Svc", "Svc.go"],
      ["the first method", withColumns, "this.go", "Svc.run"],
      ["the second method", withColumns, "go() {}", "Svc.go"],
      ["the class's name", withColumns, "Svc", "Svc"],
      ["the class's last brace", withColumns, " }", "Svc"],
    ])("finds the innermost Symbol on %s", (_, document, text, name) => {
      const at = { line: 3, column: line.lastIndexOf(text) + text.length }
      expect(document.symbolAt(FILE, at)?.name).toBe(name)
    })

    it("finds the Symbol nearest to a place outside every one", () => {
      const beside = served([written(go, "go() {}"), written(run, "run() { return this.go() }")])
      expect(beside.symbolAt(FILE, { line: 3, column: 1 })?.name).toBe("Svc.run")
      expect(beside.symbolAt(FILE, { line: 3, column: line.length + 5 })?.name).toBe("Svc.go")
    })
  })

  describe("in a class written over several lines, by its columns", () => {
    const source = [
      "class Orders { first() {",
      "    return 1",
      "  }",
      "  one() { return 1 }",
      "  two() {",
      "  } three() {",
      "  }",
      "}",
    ]
    const spanning = (name: string, start: [number, string], end: [number, string]): IRSymbol => {
      const [startLine, opening] = start
      const [endLine, closing] = end
      const symbol = declared(name, startLine, endLine, name.includes(".") ? "method" : "class")
      const startColumn = (source[startLine - 1]?.indexOf(opening) ?? 0) + 1
      const endColumn = (source[endLine - 1]?.indexOf(closing) ?? 0) + closing.length + 1
      return { ...symbol, source: { ...symbol.source, startColumn, endColumn } }
    }
    const document = served([
      spanning("Orders", [1, "class"], [8, "}"]),
      spanning("Orders.first", [1, "first"], [3, "}"]),
      spanning("Orders.one", [4, "one"], [4, "}"]),
      spanning("Orders.two", [5, "two"], [6, "}"]),
      spanning("Orders.three", [6, "three"], [7, "}"]),
    ])

    it.each([
      ["the class's name, before a method on its line", 1, "class Ord", "Orders"],
      ["the method after it", 1, "class Orders { fir", "Orders.first"],
      ["the caret right after a method's last brace", 3, "  }", "Orders.first"],
      ["the caret right after a method of one line", 4, "  one() { return 1 }", "Orders.one"],
      ["the indentation before a method", 4, " ", "Orders.one"],
      ["the brace that ends a method where another starts", 6, "  }", "Orders.two"],
      ["the method that starts there", 6, "  } thr", "Orders.three"],
      ["the class's last brace", 8, "}", "Orders"],
    ])("finds the Symbol at %s", (_, line, before, name) => {
      expect(document.symbolAt(FILE, { line, column: before.length + 1 })?.name).toBe(name)
    })
  })

  it("prefers a member of a Rust type to the type on one line", () => {
    const type = symbolAt("src/lib.rs", "Cart", 1, { language: makeLanguageId("rs") })
    const member = symbolAt("src/lib.rs", "Cart::total", 1, { language: makeLanguageId("rs") })
    const document = served([type, member])
    expect(document.symbolAt("src/lib.rs", { line: 1, column: 1 })?.name).toBe("Cart::total")
  })

  it("finds none past the last Symbol, or in another file", () => {
    expect(document.symbolAt(FILE, { line: 21, column: 1 })).toBeNull()
    expect(document.symbolAt("src/other.ts", { line: 4, column: 1 })).toBeNull()
  })

  it("lists each caller once, with every line it makes the call on", () => {
    const caller = withCallsTo(declared("ship", 30, 40), [place, 32], [place, 35], [cancel, 36])
    const withCaller = served([orders, place, cancel, caller])
    expect(withCaller.callersOf(place.id)).toEqual([{ symbol: caller, lines: [32, 35] }])
    expect(withCaller.calleesOf(caller).map(({ symbol, lines }) => [symbol.name, lines])).toEqual([
      ["place", [32, 35]],
      ["cancel", [36]],
    ])
  })
})

describe("diagnosticsOf — which changes since HEAD an editor is told of", () => {
  const before = declared("place", 2, 8)
  const movedHere = moved(makeSymbol({ id: "ts:src/old.ts#place", name: "place" }), before)
  it.each<[string, SymbolChange, string | null]>([
    ["an added Symbol", added(before), "added"],
    ["an API change", changed(before, { apiChanged: true }), "changed"],
    ["a logic change", changed(before, { logicChanged: true, syntaxChanged: true }), "changed"],
    [
      "a move to another route",
      movedChanged(makeSymbol({ id: "ts:src/old.ts#place", name: "place" }), before, {
        routesChanged: true,
      }),
      "moved+changed",
    ],
    ["a reformat", changed(before, { syntaxChanged: true }), null],
    [
      "a logic change renames alone account for",
      changed(before, {
        logicChanged: true,
        syntaxChanged: true,
        logicRenames: [{ kind: "parameter", from: "id", to: "orderId" }],
      }),
      null,
    ],
    ["a move alone", movedHere, null],
    ["a move into another Component", { ...movedHere, componentChanged: true }, "moved"],
    [
      "a Symbol now dropped",
      {
        status: "dropped-toggled",
        before,
        after: { ...before, dropped: true },
        direction: "to-dropped",
      },
      "dropped-toggled",
    ],
    [
      "a Symbol the base's scan skipped the file of",
      { status: "unknown", symbol: before, absentFrom: "base", reason: "parse-failed" },
      "unknown",
    ],
  ])("%s", (_, change, code) => {
    const diagnostics = diagnosticsOf(served([before], [change])).get(FILE) ?? []
    expect(diagnostics.map((diagnostic) => diagnostic.code ?? null)).toEqual(
      code === null ? [] : [code],
    )
  })

  it("says nothing of a Symbol the working tree no longer holds", () => {
    const gone = declared("gone", 2, 8)
    expect(diagnosticsOf(served([], [removed(gone)], [])).size).toBe(0)
  })

  it("orders a file's diagnostics by line", () => {
    const later = declared("later", 30, 31)
    const earlier = declared("earlier", 3, 4)
    const diagnostics = diagnosticsOf(served([later, earlier], [added(later), added(earlier)]))
    expect(diagnostics.get(FILE)?.map(({ range }) => range.start.line)).toEqual([2, 29])
  })
})

describe("hoverAt — the Slice a changed Symbol is in", () => {
  it(`names ${SLICE_MEMBERS_SHOWN} of the others and counts the rest`, () => {
    const members = Array.from({ length: SLICE_MEMBERS_SHOWN + 3 }, (_, index) =>
      declared(`member${String(index).padStart(2, "0")}`, index * 2 + 1, index * 2 + 2),
    )
    const [first] = members
    if (first === undefined) throw new Error("no members")
    const document = served(members, members.map(added), [sliceOf(...members)])
    const hover = hoverAt(document, FILE, { line: 1, column: 1 })
    const named = members
      .slice(1, SLICE_MEMBERS_SHOWN + 1)
      .map(({ name }) => `\`${name}\``)
      .join(", ")
    expect(markdownOf(hover)).toContain(
      `**Slice** From \`member00\`, \`member01\`, \`member02\` and 10 more (13 symbols), with ${named} and 2 more\n`,
    )
  })

  it("heads the Slice as the report does, by the route it holds", () => {
    const helper = declared("roundCents", 10, 12)
    const route = withCallsTo(
      {
        ...declared("app__post__d0", 1, 3),
        kind: "call",
        extKind: "framework:express:route",
        derivedBy: [
          "call-statement:app.post",
          "path-literal:/refunds",
          "framework:express:route:app.post",
        ],
      },
      [helper, 2],
    )
    const document = served(
      [route, helper],
      [added(route), added(helper)],
      [sliceOf(route, helper)],
    )
    expect(markdownOf(hoverAt(document, FILE, { line: 11, column: 1 }))).toContain(
      "**Slice** `POST /refunds` (2 symbols), with `app__post__d0`\n",
    )
  })

  it("says a Slice of one member is the Symbol alone", () => {
    const document = served([place], [added(place)], [sliceOf(place)])
    expect(markdownOf(hoverAt(document, FILE, { line: 3, column: 1 }))).toContain(
      "**Slice**: this Symbol alone\n",
    )
  })

  it("adds nothing to the explanation of a Symbol that did not change", () => {
    expect(markdownOf(hoverAt(served([place], []), FILE, { line: 3, column: 1 }))).not.toContain(
      "Since HEAD",
    )
  })
})

describe("codeLensesIn — the effects over a Symbol", () => {
  it("names each effect once, sorted, and puts no lens on a dropped Symbol", () => {
    const fetches = effect({ id: "network.http", target: "fetch", plugin: "effects-fetch" })
    const writes = effect({
      id: "db.write",
      target: "prisma.order.create",
      plugin: "effects-prisma",
    })
    const busy = { ...declared("busy", 3, 9), effects: [fetches, writes, fetches] }
    const dropped = { ...declared("dropped", 12, 14), effects: [writes], dropped: true }
    const lenses = codeLensesIn(served([busy, dropped]), FILE)
    expect(lenses.map(({ range, command }) => [range.start.line, command?.title])).toEqual([
      [2, "effects: db.write, network.http"],
    ])
  })
})
