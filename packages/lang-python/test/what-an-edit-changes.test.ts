import { useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { editOf, py } from "./fixtures/python"

const workspace = useScratchWorkspace("python-edit-axes")

const FILE = "pkg/a.py"

/** Each Symbol the diff reports, by name, with the axes it changed on. */
function reported(diff: DiffResult): string[] {
  return diff.symbols
    .map((change) => {
      if (change.status !== "changed")
        return `${change.status} ${"symbol" in change ? change.symbol.name : change.after.name}`
      const { delta } = change
      const axes = [
        delta.apiChanged && "api",
        delta.logicChanged && "logic",
        delta.syntaxChanged && "syntax",
        delta.visibilityChanged && "visibility",
        delta.shapeChanged && "shape",
      ].filter((axis): axis is string => typeof axis === "string")
      return `changed ${change.after.name}: ${axes.join(" ")}`
    })
    .sort()
}

async function changesOf(before: string, after: string): Promise<string[]> {
  return reported((await editOf(workspace, FILE, before, after)).diff)
}

const charge = (...body: string[]) =>
  py(
    "def charge(amount: int, currency: str = 'usd') -> Receipt:",
    ...body.map((line) => `    ${line}`),
  )

describe("an edit a formatter makes", () => {
  it("changes nothing", async () => {
    const before = charge(
      "if amount <= 0 or currency not in ('usd', 'eur'):",
      "    raise ValueError('bad amount')",
      "return gateway.charge(amount, currency=currency)",
    )
    const after = charge(
      'if (amount <= 0) or (currency not in ("usd", "eur")):  # validated upstream too',
      '    raise ValueError("bad amount")',
      "return gateway.charge(",
      "    amount,",
      "    currency=currency,",
      ")",
    )

    expect(await changesOf(before, after)).toEqual([])
  })

  it.each([
    [
      "parentheses around a conditional assigned",
      ["fee = (amount if amount > 0 else 0)", "return gateway.charge(fee)"],
      ["fee = amount if amount > 0 else 0", "return gateway.charge(fee)"],
    ],
    [
      "parentheses around a conditional argument",
      ["raise ValueError((amount if amount else currency))"],
      ["raise ValueError(amount if amount else currency)"],
    ],
    [
      "parentheses around a for loop's targets",
      ["for (code, rate) in rates:", "    gateway.charge(amount * rate)"],
      ["for code, rate in rates:", "    gateway.charge(amount * rate)"],
    ],
    [
      "parentheses around a context manager",
      ["with (gateway.session()) as session:", "    session.charge(amount)"],
      ["with gateway.session() as session:", "    session.charge(amount)"],
    ],
  ])("changes nothing when it drops %s", async (_label, before, after) => {
    expect(await changesOf(charge(...before), charge(...after))).toEqual([])
  })

  it("changes nothing when it drops a class's empty base list", async () => {
    const body = ["    def charge(self, amount: int) -> None:", "        gateway.charge(amount)"]

    expect(await changesOf(py("class Billing():", ...body), py("class Billing:", ...body))).toEqual(
      [],
    )
  })

  it("changes nothing when only a docstring's prose is reworded", async () => {
    const before = charge('"""Charge a card."""', "return gateway.charge(amount)")
    const after = charge('"""Charge the customer\'s card once."""', "return gateway.charge(amount)")

    expect(await changesOf(before, after)).toEqual([])
  })
})

describe("an edit to what a function does", () => {
  it.each([
    [
      "a guard's condition",
      ["if amount <= 0:", "    raise ValueError()", "return gateway.charge(amount)"],
      ["if amount < 0:", "    raise ValueError()", "return gateway.charge(amount)"],
      "logic syntax",
    ],
    [
      "the loop's header",
      ["for attempt in range(3):", "    gateway.charge(amount)"],
      ["for attempt in range(5):", "    gateway.charge(amount)"],
      "logic syntax",
    ],
    [
      "a local's name",
      ["receipt = gateway.charge(amount)", "return receipt"],
      ["result = gateway.charge(amount)", "return result"],
      "syntax",
    ],
    ["the exception it raises", ["raise ValueError()"], ["raise KeyError()"], "api logic syntax"],
    [
      "what a subscript is read off",
      ["if (amount or limits)[0]:", "    raise ValueError()", "return gateway.charge(amount)"],
      ["if amount or limits[0]:", "    raise ValueError()", "return gateway.charge(amount)"],
      "logic syntax",
    ],
  ])("shows on %s", async (_label, before, after, axes) => {
    expect(await changesOf(charge(...before), charge(...after))).toEqual([
      `changed charge: ${axes}`,
    ])
  })
})

describe("an edit to what a function promises", () => {
  it.each([
    [
      "a parameter",
      "def charge(amount: int) -> Receipt:",
      "def charge(amount: int, retries: int = 0) -> Receipt:",
      "api syntax",
    ],
    [
      "a parameter's type",
      "def charge(amount: int) -> Receipt:",
      "def charge(amount: float) -> Receipt:",
      "api syntax",
    ],
    [
      "the return type",
      "def charge(amount: int) -> Receipt:",
      "def charge(amount: int) -> None:",
      "api",
    ],
  ])(
    "shows %s on the api axis, and on the syntax axis an edit to the parameter list",
    async (_label, before, after, axes) => {
      const body = "    return gateway.charge(amount)"

      expect(await changesOf(py(before, body), py(after, body))).toEqual([
        `changed charge: ${axes}`,
      ])
    },
  )

  it("shows a documented exception on the api axis alone", async () => {
    const before = charge('"""Charge a card."""', "return gateway.charge(amount)")
    const after = charge(
      '"""Charge a card.',
      "",
      "Raises:",
      "    DeclinedError: when the issuer declines.",
      '"""',
      "return gateway.charge(amount)",
    )

    expect(await changesOf(before, after)).toEqual(["changed charge: api"])
  })

  it("shows a name __all__ stops exporting as an api and visibility change", async () => {
    const source = (exported: string) =>
      py(
        `__all__ = [${exported}]`,
        "def charge(amount):",
        "    return gateway.charge(amount)",
        "def refund(amount):",
        "    return gateway.refund(amount)",
      )

    expect(await changesOf(source("'charge', 'refund'"), source("'charge'"))).toEqual([
      "changed refund: api visibility",
    ])
  })
})

describe("an edit to a data model", () => {
  it("shows a field added to a dataclass on its shape", async () => {
    const model = (...fields: string[]) =>
      py(
        "from dataclasses import dataclass",
        "@dataclass",
        "class Receipt:",
        "    id: str",
        ...fields.map((field) => `    ${field}`),
      )

    expect(await changesOf(model(), model("total: int = 0"))).toEqual(["changed Receipt: shape"])
  })
})
