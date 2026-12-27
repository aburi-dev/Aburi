import { reportedChanges, soleChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { editOf, rust } from "./fixtures/rust"

const workspace = useScratchWorkspace("rust-edit-axes")

const FILE = "src/lib.rs"

async function changesOf(before: string, after: string): Promise<string[]> {
  return reportedChanges((await editOf(workspace, FILE, before, after)).diff)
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

  it.each([
    [
      "a guard's call laid out vertically",
      ["if check(amount, 1) {", "  return Err(Error::Amount);", "}", "Ok(Receipt::EMPTY)"],
      [
        "if check(",
        "  amount,",
        "  1,",
        ") {",
        "  return Err(Error::Amount);",
        "}",
        "Ok(Receipt::EMPTY)",
      ],
    ],
    [
      "a scrutinee laid out vertically",
      [
        "match pick(amount, currency) {",
        "  0 => Err(Error::Amount),",
        "  _ => Ok(Receipt::EMPTY),",
        "}",
      ],
      [
        "match pick(",
        "  amount,",
        "  currency,",
        ") {",
        "  0 => Err(Error::Amount),",
        "  _ => Ok(Receipt::EMPTY),",
        "}",
      ],
    ],
    [
      "the commas after an arm's block and the last arm",
      ["match amount {", "  0 => { Err(Error::Amount) }", "  _ => Ok(Receipt::EMPTY)", "}"],
      ["match amount {", "  0 => { Err(Error::Amount) },", "  _ => Ok(Receipt::EMPTY),", "}"],
    ],
  ])("changes nothing for %s", async (_label, before, after) => {
    expect(await changesOf(charge(...before), charge(...after))).toEqual([])
  })

  it.each([
    [
      "an attribute's list laid out vertically",
      rust("#[allow(dead_code, unused)]", "pub fn charge() -> u32 {", "  gateway::charge()", "}"),
      rust(
        "#[allow(",
        "  dead_code,",
        "  unused,",
        ")]",
        "pub fn charge() -> u32 {",
        "  gateway::charge()",
        "}",
      ),
    ],
    [
      "a derive's list laid out vertically",
      rust("#[derive(Debug, Clone)]", "pub struct Receipt { pub id: u32 }"),
      rust("#[derive(", "  Debug,", "  Clone,", ")]", "pub struct Receipt { pub id: u32 }"),
    ],
    [
      "a where clause's last comma",
      rust(
        "pub fn first<T>(items: Vec<T>) -> T",
        "where",
        "  T: Clone",
        "{",
        "  items[0].clone()",
        "}",
      ),
      rust(
        "pub fn first<T>(items: Vec<T>) -> T",
        "where",
        "  T: Clone,",
        "{",
        "  items[0].clone()",
        "}",
      ),
    ],
  ])("changes nothing for %s", async (_label, before, after) => {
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
    ["a space of the text it panics with", ['panic!("a  b")'], ['panic!("a b")'], "logic syntax"],
    [
      "a tuple of one element its guard reads, made the element",
      ["if check((amount,)) {", "  return Err(Error::Amount);", "}", "Ok(Receipt::EMPTY)"],
      ["if check((amount)) {", "  return Err(Error::Amount);", "}", "Ok(Receipt::EMPTY)"],
      "logic syntax",
    ],
    [
      "a `?` dropped",
      ["log::write(amount)?;", "Ok(Receipt::EMPTY)"],
      ["log::write(amount);", "Ok(Receipt::EMPTY)"],
      "logic syntax",
    ],
    [
      "what a call under a `?` is given",
      ["log::write(amount)?;", "Ok(Receipt::EMPTY)"],
      ["log::write(currency)?;", "Ok(Receipt::EMPTY)"],
      "syntax",
    ],
    [
      "an assertion turned into its opposite",
      ["assert_eq!(amount, 0);", "Ok(Receipt::EMPTY)"],
      ["assert_ne!(amount, 0);", "Ok(Receipt::EMPTY)"],
      "logic syntax",
    ],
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

describe("an edit to how a method takes the value it is called on", () => {
  it.each([
    ["&self", "&mut self", ["changed Repo.save: api syntax"]],
    ["&self", "self: Arc<Self>", ["changed Repo.save: api syntax"]],
    ["self", "mut self", ["changed Repo.save: syntax"]],
  ])("from %s to %s", async (before, after, changes) => {
    const save = (receiver: string) =>
      rust(`impl Repo { pub fn save(${receiver}) -> u32 { store(1) } }`)
    expect(await changesOf(save(before), save(after))).toEqual(changes)
  })
})

describe("a rename the calls a `?` is written on read", () => {
  const repo = ({ field = "db", load = "load", build = "build" }) =>
    rust(
      `pub struct Repo { ${field}: Db }`,
      "impl Repo {",
      `  fn ${load}(&self, id: u32) -> Result<User, E> {`,
      "    if id == 0 { return Err(E::Zero) }",
      `    self.${field}.find(id)`,
      "  }",
      `  fn ${build}(id: u32) -> Result<User, E> { if id == 1 { return Err(E::One) } Err(E::Two) }`,
      `  pub fn show(&self, id: u32) -> Result<User, E> { let u = self.${load}(id)?; Ok(u) }`,
      `  pub fn make(id: u32) -> Result<User, E> { let u = Self::${build}(id)?; Ok(u) }`,
      `  pub fn has(&self, id: u32) -> Result<bool, E> { self.${field}.find(id)?; Ok(true) }`,
      "}",
      "pub struct Api { repo: Repo }",
      `impl Api { pub fn get(&self) -> Result<User, E> { let u = self.repo.${load}(7)?; Ok(u) } }`,
    )

  it.each([
    [
      "a method",
      { load: "load_user" },
      { kind: "symbol", from: "Repo.load", to: "Repo.load_user" },
      ["Api.get", "Repo.show"],
    ],
    [
      "an associated function",
      { build: "build_user" },
      { kind: "symbol", from: "Repo.build", to: "Repo.build_user" },
      ["Repo.make"],
    ],
    [
      "a field",
      { field: "pool" },
      { kind: "field", from: "Repo.db", to: "Repo.pool" },
      ["Repo.has"],
    ],
  ])(
    "accounts for each caller's logic change where it is of %s",
    async (_label, renamed, rename, callers) => {
      const { diff } = await editOf(workspace, FILE, repo({}), repo(renamed))
      const logicChanges = diff.symbols.flatMap((change) =>
        change.status === "changed" && change.delta.logicChanged
          ? [[change.after.name, change.delta.logicRenames]]
          : [],
      )
      expect(logicChanges.sort()).toEqual(callers.map((caller) => [caller, [rename]]))
    },
  )
})

describe("a function deleted as another is written", () => {
  it("is no move of it where all the two share is the call each hands the error of on", async () => {
    const { diff } = await editOf(
      workspace,
      FILE,
      rust("fn load_user(path: &str) -> R { let t = fs::read_to_string(path)?; build(t, 3) }"),
      rust(
        "fn import_ledger(ledger: Ledger, at: u32) -> Result<Ledger, E> {",
        "  let raw = fs::read_to_string(ledger.name)?;",
        "  ledger.push(raw);",
        "  ledger.commit(at)",
        "}",
      ),
    )

    expect(reportedChanges(diff)).toEqual(["added import_ledger", "removed load_user"])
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

  it("shows two arms of one variant swapped on the logic axis, the variant spelled two ways", async () => {
    const kind = (...arms: string[]) =>
      rust(
        "pub enum Shape { Circle(f64), Square(f64) }",
        "impl Shape {",
        "  pub fn k(&self) -> u8 {",
        "    match self {",
        ...arms.map((arm) => `      ${arm},`),
        "    }",
        "  }",
        "}",
      )
    const [zero, any, square] = [
      "Self::Circle(0.0) => 1",
      "Shape::Circle(_) => 2",
      "Shape::Square(_) => 3",
    ]

    expect(await changesOf(kind(zero, any, square), kind(any, zero, square))).toEqual([
      "changed Shape.k: logic syntax",
    ])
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

  it.each([
    [
      "a trait it derives",
      "#[derive(Debug, Clone)]",
      "#[derive(Debug)]",
      ["changed Receipt: shape"],
    ],
    [
      "how it is serialized",
      '#[serde(rename_all = "camelCase")]',
      '#[serde(rename_all = "snake_case")]',
      ["changed Receipt: shape"],
    ],
    ["the order of what it derives", "#[derive(Debug, Clone)]", "#[derive(Clone, Debug)]", []],
    ["a lint it allows", "#[allow(dead_code)]", "", []],
  ])("shows %s", async (_label, before, after, changes) => {
    expect(await changesOf(rust(before, model()), rust(after, model()))).toEqual(changes)
  })
})

describe("a stub deleted beside another", () => {
  it("is a removal, not a duplicate of a stub that panics alike", async () => {
    const stubs = ["pub fn alpha() { todo!() }", "pub fn beta() { todo!() }"]
    const { diff } = await editOf(workspace, FILE, rust(...stubs), rust(stubs[1] ?? ""))

    expect(soleChange(diff.symbols, "removed")).toMatchObject({
      symbol: { id: "rs:src/lib.rs#alpha" },
      duplicateOf: null,
    })
  })
})
