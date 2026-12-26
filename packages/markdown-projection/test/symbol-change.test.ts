import { added, call, changed, effect, moved, removed } from "@aburi/test-support"
import type { SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectSymbolChanges } from "../src"
import { namedSymbol, none, projectChanges, relocated } from "./fixtures"
import { diffBlockOf } from "./markdown"

const writeOrder = namedSymbol("writeOrder", {
  effects: [effect({ id: "db.write", target: "prisma.order.create", plugin: "effects-prisma" })],
})
const placeOrder = namedSymbol("placeOrder")
const cancelOrder = namedSymbol("cancelOrder", {
  effects: [effect({ id: "db.write", target: "prisma.order.delete", plugin: "effects-prisma" })],
})
const addsTheCall: SymbolChange = changed(
  placeOrder,
  {
    logicChanged: true,
    syntaxChanged: true,
    calls: { ...none(), added: [call({ target: "writeOrder", line: 3, resolved: writeOrder.id })] },
  },
  { calls: [call({ target: "writeOrder", line: 3, resolved: writeOrder.id })] },
)

describe("projectSymbolChanges — each change as the report's entry for it says it", () => {
  const changes = [added(writeOrder), addsTheCall, removed(cancelOrder)]
  const projected = projectSymbolChanges(changes)
  const report = projectChanges(changes)

  it.each([
    ["an added Symbol", 0, "writeOrder", "new function with db.write"],
    [
      "a changed Symbol, its new callee noted as the report notes it",
      1,
      "placeOrder",
      "logic and syntax changed",
    ],
    ["a removed Symbol", 2, "cancelOrder", "removed function with db.write"],
  ])("gives %s the report's summary and diff lines", (_, index, name, summary) => {
    expect(projected[index]?.summary).toBe(summary)
    expect(projected[index]?.lines).toEqual(diffBlockOf(report, `### \`${name}\``))
  })

  it("gives the lines of source the report gives, where it is given the report's texts", () => {
    const edited = changed(placeOrder, { syntaxChanged: true })
    const changedSource = () => ({
      lines: [{ revision: "head" as const, line: 4, text: "retry()" }],
      membersOnly: false,
    })
    const [projection] = projectSymbolChanges([edited], changedSource)
    expect(projection?.lines).toEqual(["+ source     retry()  L4"])
    expect(projection?.lines).toEqual(
      diffBlockOf(projectChanges([edited], { changedSource }), "### `placeOrder`"),
    )
  })

  it("gives a move alone a summary and no lines", () => {
    const [projection] = projectSymbolChanges([
      moved(placeOrder, relocated(placeOrder, "src/orders/place.ts")),
    ])
    expect(projection).toEqual({ summary: "moved", lines: [] })
  })
})
