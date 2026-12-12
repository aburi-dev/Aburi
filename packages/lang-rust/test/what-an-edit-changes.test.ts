import { useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { editOf, rust } from "./fixtures/rust"

const workspace = useScratchWorkspace("rust-edit-axes")

const FILE = "src/lib.rs"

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
  rust(
    "pub fn charge(amount: u32, currency: &str) -> Result<Receipt, Error> {",
    ...body.map((line) => `  ${line}`),
    "}",
  )

describe("an edit a formatter makes", () => {
  it("changes nothing", async () => {
    const before = charge(
      'if amount == 0 || currency == "" {',
      '  return Err(Error::new("bad amount"));',
      "}",
      "gateway::charge(amount, currency)",
    )
    const after = charge(
      "// validated upstream too",
      'if (amount == 0) || (currency == r"") {',
      '  return Err(Error::new("bad amount"));',
      "}",
      "gateway::charge(",
      "  amount,",
      "  currency,",
      ")",
    )

    expect(await changesOf(before, after)).toEqual([])
  })

  it("changes nothing when only a doc comment is reworded", async () => {
    const body = ["gateway::charge(amount, currency)"]

    expect(
      await changesOf(
        `/// Charge a card.\n${charge(...body)}`,
        `/// Charge the card once.\n${charge(...body)}`,
      ),
    ).toEqual([])
  })
})

describe("an edit to what a function does", () => {
  it.each([
    [
      "a guard's condition",
      [
        "if amount == 0 {",
        "  return Err(Error::Amount);",
        "}",
        "gateway::charge(amount, currency)",
      ],
      [
        "if amount < 10 {",
        "  return Err(Error::Amount);",
        "}",
        "gateway::charge(amount, currency)",
      ],
      "logic syntax",
    ],
    [
      "the loop's header",
      ["for _ in 0..3 {", "  gateway::charge(amount, currency)?;", "}", "Ok(Receipt::EMPTY)"],
      ["for _ in 0..5 {", "  gateway::charge(amount, currency)?;", "}", "Ok(Receipt::EMPTY)"],
      "logic syntax",
    ],
    [
      "a local's name",
      ["let receipt = gateway::charge(amount, currency);", "receipt"],
      ["let result = gateway::charge(amount, currency);", "result"],
      "syntax",
    ],
    ["the value it panics with", ['panic!("declined")'], ['panic!("refused")'], "logic syntax"],
    [
      "the value its body gives back",
      ["Ok(Receipt::new(amount + 1))"],
      ["Ok(Receipt::new(amount + 2))"],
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
      "pub fn charge(amount: u32) -> Result<Receipt, Error> {",
      "pub fn charge(amount: u32, retries: u8) -> Result<Receipt, Error> {",
      "api syntax",
    ],
    [
      "a parameter's type",
      "pub fn charge(amount: u32) -> Result<Receipt, Error> {",
      "pub fn charge(amount: u64) -> Result<Receipt, Error> {",
      "api syntax",
    ],
    [
      "its return type",
      "pub fn charge(amount: u32) -> Result<Receipt, Error> {",
      "pub fn charge(amount: u32) -> Option<Receipt> {",
      "api",
    ],
    [
      "its visibility",
      "pub fn charge(amount: u32) -> Result<Receipt, Error> {",
      "pub(crate) fn charge(amount: u32) -> Result<Receipt, Error> {",
      "api visibility",
    ],
    [
      "async, an effect wrapper",
      "pub fn charge(amount: u32) -> Result<Receipt, Error> {",
      "pub async fn charge(amount: u32) -> Result<Receipt, Error> {",
      "api",
    ],
  ])("shows %s on the api axis", async (_label, before, after, axes) => {
    const body = ["  gateway::charge(amount)", "}"]

    expect(await changesOf(rust(before, ...body), rust(after, ...body))).toEqual([
      `changed charge: ${axes}`,
    ])
  })
})

describe("an edit to an algebraic data type and the matches on it", () => {
  const shapes = (variants: string[], ...arms: string[]) =>
    rust(
      `enum Shape { ${variants.join(", ")} }`,
      "",
      "pub fn area(s: Shape) -> f64 {",
      "  match s {",
      ...arms.map((arm) => `    ${arm},`),
      "  }",
      "}",
    )

  const CIRCLE = "Shape::Circle(r) => r * r * 3.14"
  const SQUARE = "Shape::Square(a) => a * a"

  it("shows a variant added to a private enum on its api, and the match it leaves out on its api alone", async () => {
    expect(
      await changesOf(
        shapes(["Circle(f64)", "Square(f64)"], CIRCLE, SQUARE),
        shapes(["Circle(f64)", "Square(f64)", "Unit"], CIRCLE, SQUARE),
      ),
    ).toEqual(["changed Shape: api syntax shape", "changed area: api"])
  })

  it("shows an arm added on the logic axis, and the match it makes exhaustive on the api axis", async () => {
    const variants = ["Circle(f64)", "Square(f64)", "Unit"]

    expect(
      await changesOf(
        shapes(variants, CIRCLE, SQUARE),
        shapes(variants, CIRCLE, SQUARE, "Shape::Unit => 0.0"),
      ),
    ).toEqual(["changed area: api logic syntax"])
  })

  it("shows two arms of distinct variants swapped on the syntax axis alone", async () => {
    const variants = ["Circle(f64)", "Square(f64)"]

    expect(
      await changesOf(shapes(variants, CIRCLE, SQUARE), shapes(variants, SQUARE, CIRCLE)),
    ).toEqual(["changed area: syntax"])
  })

  it("shows two arms swapped on the logic axis where a catch-all decides which runs", async () => {
    const variants = ["Circle(f64)", "Square(f64)", "Unit"]

    expect(
      await changesOf(shapes(variants, CIRCLE, "_ => 0.0"), shapes(variants, "_ => 0.0", CIRCLE)),
    ).toEqual(["changed area: logic syntax"])
  })
})

describe("an edit to a data model", () => {
  const model = (...fields: string[]) =>
    rust("pub struct Receipt {", "  pub id: String,", ...fields.map((field) => `  ${field},`), "}")

  it("shows a field added to a struct on its shape", async () => {
    expect(await changesOf(model(), model("pub total: u64"))).toEqual(["changed Receipt: shape"])
  })
})
