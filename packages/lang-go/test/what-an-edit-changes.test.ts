import { useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { editOf, go } from "./fixtures/go"

const workspace = useScratchWorkspace("go-edit-axes")

const FILE = "pkg/a.go"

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
  go(
    "func Charge(amount int, currency string) (*Receipt, error) {",
    ...body.map((line) => `\t${line}`),
    "}",
  )

describe("an edit a formatter makes", () => {
  it("changes nothing", async () => {
    const before = charge(
      'if amount <= 0 || currency == "" {',
      '\treturn nil, errors.New("bad amount")',
      "}",
      "return gateway.Charge(amount, currency)",
    )
    const after = charge(
      "// validated upstream too",
      "if (amount <= 0) || (currency == ``) {",
      '\treturn nil, errors.New("bad amount");',
      "}",
      "return gateway.Charge(",
      "\tamount,",
      "\tcurrency,",
      ")",
    )

    expect(await changesOf(before, after)).toEqual([])
  })

  it("changes nothing when only a doc comment is reworded", async () => {
    const body = ["return gateway.Charge(amount, currency)"]

    expect(
      await changesOf(
        `// Charge a card.\n${charge(...body)}`,
        `// Charge the card once.\n${charge(...body)}`,
      ),
    ).toEqual([])
  })
})

describe("an edit to what a function does", () => {
  it.each([
    [
      "a guard's condition",
      [
        "if amount <= 0 {",
        "\treturn nil, ErrAmount",
        "}",
        "return gateway.Charge(amount, currency)",
      ],
      [
        "if amount < 0 {",
        "\treturn nil, ErrAmount",
        "}",
        "return gateway.Charge(amount, currency)",
      ],
      "logic syntax",
    ],
    [
      "the loop's header",
      ["for i := 0; i < 3; i++ {", "\tgateway.Charge(amount, currency)", "}", "return nil, nil"],
      ["for i := 0; i < 5; i++ {", "\tgateway.Charge(amount, currency)", "}", "return nil, nil"],
      "logic syntax",
    ],
    [
      "a local's name",
      ["receipt, err := gateway.Charge(amount, currency)", "return receipt, err"],
      ["result, err := gateway.Charge(amount, currency)", "return result, err"],
      "syntax",
    ],
    ["the value it panics with", ['panic("declined")'], ['panic("refused")'], "logic syntax"],
  ])("shows on %s", async (_label, before, after, axes) => {
    expect(await changesOf(charge(...before), charge(...after))).toEqual([
      `changed Charge: ${axes}`,
    ])
  })
})

describe("an edit to what a function promises", () => {
  it.each([
    [
      "a parameter",
      "func Charge(amount int) (*Receipt, error) {",
      "func Charge(amount int, retries int) (*Receipt, error) {",
      "api syntax",
    ],
    [
      "a parameter's type",
      "func Charge(amount int) (*Receipt, error) {",
      "func Charge(amount int64) (*Receipt, error) {",
      "api syntax",
    ],
    [
      "a result",
      "func Charge(amount int) (*Receipt, error) {",
      "func Charge(amount int) error {",
      "api",
    ],
  ])(
    "shows %s on the api axis, and on the syntax axis an edit to the parameter list",
    async (_label, before, after, axes) => {
      const body = ["\treturn gateway.Charge(amount)", "}"]

      expect(await changesOf(go(before, ...body), go(after, ...body))).toEqual([
        `changed Charge: ${axes}`,
      ])
    },
  )
})

describe("an edit to a data model", () => {
  const model = (...fields: string[]) =>
    go(
      "type Receipt struct {",
      '\tID string `json:"id"`',
      ...fields.map((field) => `\t${field}`),
      "}",
    )

  it("shows a field added to a struct on its shape", async () => {
    expect(await changesOf(model(), model("Total int"))).toEqual(["changed Receipt: shape"])
  })

  it("shows a field's tag on its shape", async () => {
    const tagged = (tag: string) =>
      go("type Receipt struct {", `\tID string \`json:"${tag}"\``, "}")

    expect(await changesOf(tagged("id"), tagged("receipt_id"))).toEqual(["changed Receipt: shape"])
  })
})

describe("an edit to a constant block", () => {
  it("shows each constant whose iota value an inserted one shifts", async () => {
    const modes = (...names: string[]) =>
      go(
        "type Mode int",
        "",
        "const (",
        ...names.map((name, index) => (index === 0 ? `\t${name} Mode = iota` : `\t${name}`)),
        ")",
      )

    expect(
      await changesOf(modes("Read", "Write", "Exec"), modes("Read", "Append", "Write", "Exec")),
    ).toEqual(["added Append", "changed Exec: logic", "changed Write: logic"])
  })
})
