import { reportedChanges, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { editOf, go } from "./fixtures/go"

const workspace = useScratchWorkspace("go-edit-axes")

const FILE = "pkg/a.go"

async function changesOf(before: string, after: string): Promise<string[]> {
  return reportedChanges((await editOf(workspace, FILE, before, after)).diff)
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
    [
      "a call no longer deferred",
      ["defer gateway.Close()", "return nil, nil"],
      ["gateway.Close()", "return nil, nil"],
      "logic syntax",
    ],
    [
      "a call run in a goroutine",
      ["audit(amount)", "return nil, nil"],
      ["go audit(amount)", "return nil, nil"],
      "logic syntax",
    ],
    [
      "what a deferred call is given",
      ["defer audit(amount)", "return nil, nil"],
      ["defer audit(currency)", "return nil, nil"],
      "syntax",
    ],
    [
      "what a call with type arguments is given in a goroutine",
      ["go audit[int](amount)", "return nil, nil"],
      ["go audit[int](retries)", "return nil, nil"],
      "syntax",
    ],
    ["the value it panics with", ['panic("declined")'], ['panic("refused")'], "logic syntax"],
    ["a space of the text it panics with", ['panic("a  b")'], ['panic("a b")'], "logic syntax"],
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

describe("an edit to the receiver a method is declared on", () => {
  it.each([
    ["(r Receipt)", "(r *Receipt)", ["changed Receipt.Total: api syntax"]],
    ["(r Receipt)", "(receipt Receipt)", ["changed Receipt.Total: syntax"]],
  ])("from %s to %s", async (before, after, changes) => {
    const total = (receiver: string) => go(`func ${receiver} Total() int { return sum(1) }`)
    expect(await changesOf(total(before), total(after))).toEqual(changes)
  })
})

describe("a rename a method's rules read off its receiver", () => {
  const store = ({ field = "mu", free = "free", receiver = "s" }) =>
    go(
      `type Store struct { ${field} sync.Mutex }`,
      `func (${receiver} *Store) ${free}(id int) { if id > 0 { panic("held") } }`,
      `func (${receiver} *Store) Close(id int) {`,
      `\t${receiver}.${field}.Lock()`,
      `\tdefer ${receiver}.${field}.Unlock()`,
      `\tdefer ${receiver}.${free}(id)`,
      "}",
    )

  it.each([
    [
      "the method it defers",
      { free: "release" },
      [{ kind: "symbol", from: "Store.free", to: "Store.release" }],
    ],
    [
      "the field it defers a call on",
      { field: "lock" },
      [{ kind: "field", from: "Store.mu", to: "Store.lock" }],
    ],
    ["the receiver itself", { receiver: "st" }, [{ kind: "parameter", from: "s", to: "st" }]],
    [
      "the receiver and the field at once",
      { receiver: "st", field: "lock" },
      [
        { kind: "field", from: "Store.mu", to: "Store.lock" },
        { kind: "parameter", from: "s", to: "st" },
      ],
    ],
  ])("accounts for the logic change where it is %s", async (_label, renamed, logicRenames) => {
    const { diff } = await editOf(workspace, FILE, store({}), store(renamed))
    const close = diff.symbols.find(
      (change) => change.status === "changed" && change.after.name === "Store.Close",
    )
    expect(close).toMatchObject({ delta: { logicChanged: true, logicRenames } })
  })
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
