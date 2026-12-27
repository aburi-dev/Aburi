import { describe, expect, it } from "vitest"
import { rulesOf, rust } from "./fixtures/rust"

type RuleRow = [type: string, text: string | null]

function rows(rules: Awaited<ReturnType<typeof rulesOf>>): RuleRow[] {
  return rules.map((rule) => [
    rule.type === "loop" ? `loop ${rule.loopKind}` : rule.type,
    rule.condition ?? rule.what ?? rule.expr ?? null,
  ])
}

async function rulesIn(...body: string[]): Promise<RuleRow[]> {
  const source = rust(
    "enum Shape { Circle(f64), Square(f64), Unit }",
    "fn f(x: i32, items: Vec<i32>, o: Option<i32>, s: Shape) -> i32 {",
    ...body.map((line) => `  ${line}`),
    "  0",
    "}",
  )
  return rows(await rulesOf(source, "f"))
}

describe("the rules a body states", () => {
  it.each<[string, string[], RuleRow[]]>([
    [
      "a guard that returns",
      ["if x < 0 {", "  return x * -1;", "}"],
      [
        ["guard", "x < 0"],
        ["return", "x * -1"],
      ],
    ],
    [
      "a guard that panics",
      ["if x == 0 {", '  panic!("zero: {}", x);', "}"],
      [
        ["guard", "x == 0"],
        ["throw", '"zero: {}", x'],
      ],
    ],
    [
      "a guard that never returns",
      ["if x == 0 {", "  unreachable!();", "}"],
      [
        ["guard", "x == 0"],
        ["throw", ""],
      ],
    ],
    [
      "a guard that exits the process",
      ["if x == 0 {", "  std::process::exit(1);", "}"],
      [["guard", "x == 0"]],
    ],
    [
      "a guard on a pattern",
      ["if let Some(n) = o {", "  return n;", "}"],
      [["guard", "let Some(n) = o"]],
    ],
    ["a let-else", ["let Some(n) = o else {", "  return 1;", "};"], [["guard", "let Some(n) = o"]]],
    [
      "a guard that leaves the loop around it",
      ["for i in items {", "  if i > x {", "    break;", "  }", "}"],
      [
        ["loop for", "i in items"],
        ["guard", "i > x"],
      ],
    ],
    [
      "a guard that continues a labelled loop",
      [
        "'outer: loop {",
        "  while x > 0 {",
        "    if x > 3 {",
        "      continue 'outer;",
        "    }",
        "  }",
        "}",
      ],
      [
        ["loop while", null],
        ["loop while", "x > 0"],
        ["guard", "x > 3"],
      ],
    ],
    [
      "a guard whose loop returns from inside what it breaks with",
      [
        "if x > 1 {",
        "  loop {",
        "    break match o { Some(n) => n, None => return 1 };",
        "  };",
        "}",
      ],
      [
        ["guard", "x > 1"],
        ["loop while", null],
        ["match", "o"],
        ["case", "None"],
        ["case", "Some(n)"],
      ],
    ],
    [
      "a branch whose loop only breaks",
      ["if x > 1 {", "  loop {", "    break 1;", "  };", "}"],
      [
        ["branch", "x > 1"],
        ["loop while", null],
      ],
    ],
    [
      "a branch, its else if and its else",
      ["if x > 1 {", "  go1();", "} else if x < 0 {", "  go2();", "} else {", "  go3();", "}"],
      [
        ["branch", "x > 1"],
        ["branch", "x < 0"],
      ],
    ],
    [
      "a while let",
      ["while let Some(n) = o {", "  go1();", "}"],
      [["loop while", "let Some(n) = o"]],
    ],
    [
      "an assertion, its message left out",
      ['assert!(x > 0, "x is {}", x);', 'assert_eq!(x, 1, "one");', "debug_assert_ne!(x, 2);"],
      [
        ["guard", "x > 0"],
        ["guard", "x == 1"],
        ["guard", "x != 2"],
      ],
    ],
    [
      "an assertion of two operands, each in parentheses where it binds no tighter than a comparison",
      [
        "assert_eq!(x > 0 || x < 9, true);",
        "assert_ne!(items.len() + 1, 0..x);",
        "debug_assert_eq!(HashMap::<A, Vec<B>>::new(), x as u64,);",
        "assert_eq!(x);",
      ],
      [
        ["guard", "(x > 0 || x < 9) == true"],
        ["guard", "items.len() + 1 != (0 .. x)"],
        ["guard", "HashMap::< A, Vec < B >>::new() == x as u64"],
        ["guard", "x"],
      ],
    ],
    [
      "an assertion given nothing",
      ["assert!();", "assert_eq!();"],
      [
        ["guard", ""],
        ["guard", ""],
      ],
    ],
    [
      "a match on values, arms in source order",
      ["match x {", "  1 | 2 => go1(),", "  n if n > 9 => go2(),", "  _ => {}", "}"],
      [
        ["match", "x"],
        ["case", "1 | 2"],
        ["case", "n if n > 9"],
        ["case", "_"],
      ],
    ],
    [
      "a match whose catch-alls are guarded, each guard kept",
      ["match x {", "  _ if x < 0 => go1(),", "  _ if x == 0 => go2(),", "  _ => go3(),", "}"],
      [
        ["match", "x"],
        ["case", "_ if x < 0"],
        ["case", "_ if x == 0"],
        ["case", "_"],
      ],
    ],
    ["a returned expression", ["return x + 1;"], [["return", "x + 1"]]],
  ])("%s", async (_label, body, expected) => {
    expect(await rulesIn(...body)).toEqual(expected)
  })

  it("states a branch for an if whose return sits in a closure or an async block", async () => {
    expect(
      await rulesIn(
        "if x > 0 {",
        "  let later = || { return 1; };",
        "  let fut = async { return 2; };",
        "}",
      ),
    ).toEqual([["branch", "x > 0"]])
  })

  it("states a branch for an if whose break leaves only a loop inside it, or whose `?` may return", async () => {
    expect(
      await rulesIn(
        "if x > 0 {",
        "  loop {",
        "    break;",
        "  }",
        "}",
        "if x > 1 {",
        "  parse(x)?;",
        "}",
      ),
    ).toEqual([
      ["branch", "x > 0"],
      ["loop while", null],
      ["branch", "x > 1"],
      ["propagate", "parse(…)?"],
    ])
  })

  it.each([
    ["load(x)?;", ["load(…)?"]],
    ["load()?;", ["load()?"]],
    ["s.repo.find(x, 1).await?;", ["s.repo.find(…).await?"]],
    ["Client::new().get(x).send()?;", ["Client::new().get(…).send()?"]],
    [
      "items.iter().collect::<Result<Vec<_>, _>>()?;",
      ["items.iter().collect::<Result<Vec<_>, _>>()?"],
    ],
    ["sqlx::query!(x).run()?;", ["sqlx::query!(…).run()?"]],
    ["row![]?;", ["row![]?"]],
    ["o?;", ["o?"]],
    ["s.parts[0]?;", ["s.parts[0]?"]],
    ["(if x > 0 { o } else { None })?;", ["(if x > 0 { o } else { None })?"]],
    ["open(x)?.read(1)?;", ["open(…)?", "open(…)?.read(…)?"]],
    ["send(open(x)?)?;", ["open(…)?", "send(…)?"]],
  ])("states each `?` of %s, in the order they run", async (statement, texts) => {
    const propagated = (await rulesIn(statement)).filter(([type]) => type === "propagate")
    expect(propagated).toEqual(texts.map((text) => ["propagate", text]))
  })

  it("states a `?` at the line it is written on", async () => {
    const source = rust("fn f() {", "  open()?", "    .read()", "    .last()?;", "}")
    expect((await rulesOf(source, "f")).map(({ line, expr }) => [line, expr])).toEqual([
      [2, "open()?"],
      [4, "open()?.read().last()?"],
    ])
  })

  it.each([
    "return go1(x);",
    "return x;",
    "return (x, 1);",
    "return Some(x);",
    "return Ok(&items);",
    "return s.radius;",
  ])("states nothing for %s", async (statement) => {
    expect(await rulesIn(statement)).toEqual([])
  })

  it("reads the value a body gives back without a return, through each branch and arm", async () => {
    const source = rust(
      "fn f(x: i32, o: Option<i32>) -> i32 {",
      "  if x > 0 {",
      "    x * 2",
      "  } else {",
      "    match o {",
      "      Some(n) => n + 1,",
      "      None => { x - 1 }",
      "    }",
      "  }",
      "}",
    )

    expect(rows(await rulesOf(source, "f"))).toEqual([
      ["branch", "x > 0"],
      ["return", "x * 2"],
      ["match", "o"],
      ["case", "None"],
      ["return", "x - 1"],
      ["case", "Some(n)"],
      ["return", "n + 1"],
    ])
  })

  it.each(["x + 1;", "{ x + 1 };", "{ x + 1 } /* counted */ ;", "{ x + 1 };;"])(
    "reads no value from a body that ends with %s",
    async (statement) => {
      const source = rust("fn f(x: i32) {", `  ${statement}`, "}")

      expect(await rulesOf(source, "f")).toEqual([])
    },
  )
})

describe("a match whose arms may run in any order", () => {
  const UNORDERED = [
    "match s {",
    "  Shape::Unit => go1(),",
    "  Shape::Square(a) => {",
    "    if a > 1.0 { return 1; }",
    "  }",
    "  Shape::Circle(r) => go2(r),",
    "}",
  ]

  it("reads its arms in variant order, every rule at the match's line", async () => {
    const source = rust(
      "enum Shape { Circle(f64), Square(f64), Unit }",
      "fn f(s: Shape) -> i32 {",
      ...UNORDERED,
      "  0",
      "}",
    )
    const rules = await rulesOf(source, "f")

    expect(rows(rules)).toEqual([
      ["match", "s"],
      ["case", "Shape::Circle(r)"],
      ["case", "Shape::Square(a)"],
      ["guard", "a > 1.0"],
      ["case", "Shape::Unit"],
    ])
    expect(new Set(rules.map((rule) => rule.line))).toEqual(new Set([3]))
  })

  it("orders an or-pattern's arm by the first variant it names", async () => {
    const source = rust(
      "enum Shape { Circle(f64), Square(f64), Unit }",
      "fn f(s: Shape) {",
      "  match s {",
      "    Shape::Unit => go1(),",
      "    Shape::Square(_) | Shape::Circle(_) => go2(),",
      "  }",
      "}",
    )
    const rules = await rulesOf(source, "f")

    expect(rows(rules)).toEqual([
      ["match", "s"],
      ["case", "Shape::Square(_) | Shape::Circle(_)"],
      ["case", "Shape::Unit"],
    ])
    expect(new Set(rules.map((rule) => rule.line))).toEqual(new Set([3]))
  })

  it("states the scrutinee's rules at the match's line too, wherever its lines break", async () => {
    const arms = ["  E::A => { if c { go1() } else { go2() } }", "  E::B => 0,", "}"]
    const oneLine = rust(
      "enum E { A, B }",
      "fn f(c: bool) -> i32 {",
      "match pick(if c { 1 } else { 2 }) {",
      ...arms,
      "}",
    )
    const wrapped = rust(
      "enum E { A, B }",
      "fn f(c: bool) -> i32 {",
      "match pick(",
      "  if c { 1 } else { 2 },",
      ") {",
      ...arms,
      "}",
    )

    const [one, other] = [await rulesOf(oneLine, "f"), await rulesOf(wrapped, "f")]

    expect(rows(other)).toEqual(rows(one))
    expect(new Set([...one, ...other].map((rule) => rule.line))).toEqual(new Set([3]))
  })

  it.each([
    ["a guarded arm", ["match o {", "  Some(n) if n > 0 => go1(),", "  None => go2(),", "}"]],
    ["an arm that catches all", ["match o {", "  None => go1(),", "  _ => go2(),", "}"]],
    [
      "a variant named twice",
      ["match o {", "  Some(0) => go1(),", "  None => go2(),", "  Some(_) => go3(),", "}"],
    ],
  ])("keeps source order and lines for %s", async (_label, body) => {
    const source = rust("fn f(o: Option<i32>) {", ...body.map((line) => `  ${line}`), "}")
    const rules = await rulesOf(source, "f")

    expect(rules.map((rule) => rule.line)).toEqual(
      [...rules.map((rule) => rule.line)].sort((a, b) => a - b),
    )
    expect(new Set(rules.map((rule) => rule.line)).size).toBeGreaterThan(1)
  })
})

describe("the rules a declaration without a body states", () => {
  it.each([
    ["a run of spaces", '"a   b"', String.raw`"a \u{20}\u{20}b"`],
    ["a run of spaces in a raw string", 'r#"a  b"#', String.raw`"a \u{20}b"`],
    [
      "a run of spaces after a line break it escapes",
      String.raw`"a\n  b"`,
      String.raw`"a\n \u{20}b"`,
    ],
    ["a run of spaces in bytes", 'b"a  b"', String.raw`b"a \x20b"`],
    ["bytes no reader can see", String.raw`b"\xA0\0\t"`, String.raw`b"\xa0\x00\t"`],
    ["a byte", String.raw`b'\x41'`, "b'A'"],
    ["a character no reader can see", String.raw`'\u{A0}'`, String.raw`'\u{a0}'`],
    [
      "characters no reader can see",
      String.raw`"\u{A0}\u{200b}\u{E0001}\u{8}"`,
      String.raw`"\u{a0}\u{200b}\u{e0001}\u{8}"`,
    ],
    ["the lines it is laid out over", '"a\n    b  c\n"', String.raw`"a\n b \u{20}c\n"`],
  ])("is a literal in one spelling, for %s", async (_label, literal, spelled) => {
    const rules = await rulesOf(rust(`const TEXT: Text = ${literal};`), "TEXT")

    expect(rows(rules)).toEqual([["value", spelled]])
  })

  it("is the value a constant or a static holds", async () => {
    const source = rust("const LIMIT: u32 = 10 * 2;", 'static NAME: &str = r"a";')

    expect(rows(await rulesOf(source, "LIMIT"))).toEqual([["value", "10 * 2"]])
    expect(rows(await rulesOf(source, "NAME"))).toEqual([["value", '"a"']])
  })

  it.each([
    [
      "a lazily built set's elements, a computed one aside",
      'LazyLock::new(|| HashSet::from([\n    "owner", // everything\n    "guest",\n    role_of(1),\n]))',
      ['"owner"', '"guest"'],
    ],
    [
      "a map's entries, built in a block",
      'Lazy::new(|| { HashMap::<&str, u32>::from([("a", 1), ("b", 2)]) })',
      ['("a", 1)', '("b", 2)'],
    ],
    [
      "a collection built where it is declared",
      "std::collections::BTreeSet::from([1, 2])",
      ["1", "2"],
    ],
    ["nothing of a closure that does more", "LazyLock::new(|| { log(); HashSet::from([1]) })", []],
    ["nothing of a collection built from a name", "LazyLock::new(|| HashSet::from(BASE))", []],
    ["nothing of another type's array", "Roles::from([1])", []],
  ])("is %s", async (_label, value, values) => {
    const rules = await rulesOf(rust(`static HELD: Held = ${value};`), "HELD")

    expect(rows(rules)).toEqual(values.map((held) => ["value", held]))
  })
})

describe("what the names in a condition were given", () => {
  async function givenIn(...body: string[]): Promise<[string, readonly string[]][]> {
    const source = rust("fn f(x: i32, o: Option<i32>) -> i32 {", ...body, "  0", "}")
    const rules = await rulesOf(source, "f")
    return rules.flatMap((rule) =>
      rule.given === undefined ? [] : [[rule.condition ?? "", rule.given]],
    )
  }

  it.each<[string, string[], [string, string[]][]]>([
    ["a `let`", ["let ok = x > 0;", "if !ok { return 1; }"], [["!ok", ["ok = x > 0"]]]],
    [
      "the `let`s a `let` is made of, and no further",
      ["let a = x;", "let b = a + 1;", "let c = b * 2;", "while c > 0 { go(); }"],
      [["c > 0", ["c = b * 2", "b = a + 1"]]],
    ],
    [
      "a let-else and a match, by what they read",
      ["let n = o.map(g);", "let Some(m) = n else { return 1; };", "match n { _ => go() };"],
      [
        ["let Some(m) = n", ["n = o.map(g)"]],
        ["n", ["n = o.map(g)"]],
      ],
    ],
    [
      "a name a pattern takes, with the pattern",
      [
        "let (a, mut b) = pair(x);",
        "let S { radius: r } = s();",
        "let Some(n) = o.map(g) else { return 1; };",
        "if a > b && r > 0 { go(); }",
        "if n > 0 { go(); }",
      ],
      [
        ["a > b && r > 0", ["(a, mut b) = pair(x)", "S { radius: r } = s()"]],
        ["n > 0", ["Some(n) = o.map(g)"]],
      ],
    ],
    [
      "what an `if let` matches, and no name its pattern binds",
      ["let n = x;", "if let Some(n) = o.map(|m| m + n) { return n; }"],
      [["let Some(n) = o.map(|m| m + n)", ["n = x"]]],
    ],
    [
      "a chain, the names its patterns bind by those",
      [
        "let n = x;",
        "let m = x + 1;",
        "if let Some(n) = o && n > 5 && m > n { go(); }",
        "while n > 5 && let Some(n) = o && n > 6 { go(); }",
      ],
      [
        ["let Some(n) = o && n > 5 && m > n", ["m = x + 1"]],
        ["n > 5 && let Some(n) = o && n > 6", ["n = x"]],
      ],
    ],
    [
      "a name declared again, by the nearer declaration",
      ["let ok = x > 0;", "let ok = x > 1;", "if ok { go(); }"],
      [["ok", ["ok = x > 1"]]],
    ],
  ])("reads %s", async (_label, body, expected) => {
    expect(await givenIn(...body)).toEqual(expected)
  })

  it.each([
    ["a parameter", ["if x > 0 { go(); }"]],
    ["a `let mut`, which may hold another value by then", ["let mut n = x;", "if n > 0 { go(); }"]],
    [
      "a name a pattern lets change",
      ["let (mut a, _) = pair(x);", "let S { mut radius } = s();", "if a > radius { go(); }"],
    ],
    ["a closure with statements of its own", ["let g = |y| { go(); y };", "if g(x) > 0 { go(); }"]],
    ["a field that shares a name", ["let a = x;", "if s.a > 0 { go(); }"]],
    [
      "a path that shares a name",
      ["let config = x;", "if config::debug() && a::config > 0 { go(); }"],
    ],
  ])("leaves out %s", async (_label, body) => {
    expect(await givenIn(...body)).toEqual([])
  })
})
