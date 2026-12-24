import { call, fp, httpRoute, languageId, relativePath, symbolId } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  bare,
  changesBetween,
  diffSymbols,
  dropped,
  failCaller,
  fn,
  guarded,
  method,
  RENDER,
} from "./helpers"

const inPython = (symbol: IRSymbol): IRSymbol => ({
  ...symbol,
  id: symbolId(symbol.id.replace(/^ts:/, "py:").replace(/\.ts#/, ".py#")),
  language: languageId("py"),
  source: {
    ...symbol.source,
    file: relativePath(symbol.source.file.replace(/\.ts$/, ".py")),
  },
})

const PORT_IS_A_RENAME = new Map([["src/invoice.ts", "src/invoice.py"]])

describe("a Symbol ported to another language", () => {
  describe.each<[string, ReadonlyMap<string, string> | null]>([
    ["", null],
    [", its file one git calls renamed", PORT_IS_A_RENAME],
  ])("is one removed and one added%s", (_, gitRenames) => {
    it.each<[string, readonly IRSymbol[]]>([
      ["a lone body of one logic", [guarded("src/invoice.ts", "Invoice.render", RENDER)]],
      ["a class whose name says two words", [bare("src/invoice.ts", "InvoiceRenderer")]],
      ["a function of one name and signature", [fn("src/invoice.ts", "computeLineTotal", "total")]],
      [
        "a class and the method it holds",
        [
          bare("src/invoice.ts", "Invoice"),
          method("src/invoice.ts", "Invoice.renderLines", "lines"),
        ],
      ],
      [
        "a handler and the route it serves",
        [fn("src/invoice.ts", "read", "read", { routes: [httpRoute("GET", "/invoices/{id}")] })],
      ],
    ])("%s", (_, symbols) => {
      const { summary } = diffSymbols(symbols, symbols.map(inPython), { gitRenames })
      expect(summary).toMatchObject({
        removed: symbols.length,
        added: symbols.length,
        moved: 0,
        movedChanged: 0,
        changed: 0,
      })
    })
  })

  it("is one dropped removal and one dropped addition when both are dropped", () => {
    const dto = dropped("src/dto.ts", "CreateUserDto")
    const diff = diffSymbols([dto], [inPython(dto)])
    expect(diff.symbols).toEqual([])
    expect(diff.summary).toMatchObject({ droppedRemoved: 1, droppedAdded: 1, moved: 0 })
  })

  it("is no duplicate of the port holding its logic and syntax", () => {
    const helper = guarded("src/invoice.ts", "assertPositive", RENDER, "function")
    const diff = diffSymbols([helper], [inPython(helper)])
    expect(diff.symbols).toContainEqual({ status: "removed", symbol: helper, duplicateOf: null })
  })

  it("does not take the base a Symbol of its own language pairs with", () => {
    const base = guarded("src/old.ts", "Invoice.render", RENDER)
    const moved = guarded("src/new.ts", "Receipt.print", RENDER)
    expect(changesBetween([base], [inPython(base), moved])).toEqual([
      "added py:src/old.py#Invoice.render",
      "moved ts:src/old.ts#Invoice.render -> ts:src/new.ts#Receipt.print",
    ])
  })

  it("is not followed through a caller into another language", () => {
    const callee = fn("src/old.ts", "fail", "old")
    const port = inPython(fn("src/new.ts", "fail", "new"))
    const caller = failCaller("src/caller.ts", "caller", callee.id)
    const after = {
      ...caller,
      calls: [call({ target: "fail", line: 2, resolved: port.id })],
      fingerprint: fp("after"),
    }
    expect(diffSymbols([callee, caller], [port, after]).summary).toMatchObject({
      removed: 1,
      added: 1,
    })
  })
})
