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
    expect(document.symbolAt(FILE, line)?.name).toBe(name)
  })

  it("finds none past the last Symbol, or in another file", () => {
    expect(document.symbolAt(FILE, 21)).toBeNull()
    expect(document.symbolAt("src/other.ts", 4)).toBeNull()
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
    ["a move alone", moved(makeSymbol({ id: "ts:src/old.ts#place", name: "place" }), before), null],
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
    const hover = hoverAt(document, FILE, 1)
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
    expect(markdownOf(hoverAt(document, FILE, 11))).toContain(
      "**Slice** `POST /refunds` (2 symbols), with `app__post__d0`\n",
    )
  })

  it("says a Slice of one member is the Symbol alone", () => {
    const document = served([place], [added(place)], [sliceOf(place)])
    expect(markdownOf(hoverAt(document, FILE, 3))).toContain("**Slice**: this Symbol alone\n")
  })

  it("adds nothing to the explanation of a Symbol that did not change", () => {
    expect(markdownOf(hoverAt(served([place], []), FILE, 3))).not.toContain("Since HEAD")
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
