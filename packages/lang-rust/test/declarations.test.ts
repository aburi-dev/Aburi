import { ABSTRACT_DECLARATION_DERIVED_BY, AMBIENT_DECLARATION_DERIVED_BY } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { rulesOf, rust, symbolNamed, symbolsOf } from "./fixtures/rust"

describe("what is a Symbol", () => {
  it.each([
    ["fn f() {}", "f", "function", ["rust:function"]],
    ["impl User { fn save(&self) {} }", "User.save", "method", ["rust:method"]],
    ["impl<T> List<T> { fn push(&mut self, v: T) {} }", "List.push", "method", ["rust:method"]],
    [
      "impl fmt::Display for User { fn fmt(&self) {} }",
      "User.fmt",
      "method",
      ["rust:method", "rust:trait-impl"],
    ],
    [
      "trait Shape { fn describe(&self) -> String { String::new() } }",
      "Shape.describe",
      "method",
      ["rust:trait-method"],
    ],
    [
      "trait Shape { fn area(&self) -> f64; }",
      "Shape.area",
      "method",
      ["rust:trait-method", ABSTRACT_DECLARATION_DERIVED_BY],
    ],
    ["struct User { id: u32 }", "User", "class", ["rust:struct"]],
    ["struct Meters(f64);", "Meters", "class", ["rust:struct"]],
    ["struct Unit;", "Unit", "class", ["rust:struct"]],
    ["union Bits { i: u32, f: f32 }", "Bits", "class", ["rust:union"]],
    ["enum Shape { Circle(f64) }", "Shape", "enum", ["rust:enum"]],
    ["trait Shape: Display {}", "Shape", "interface", ["rust:trait"]],
    ["type Res<T> = Result<T, Error>;", "Res", "type", ["rust:type-alias"]],
    ["const MAX: u32 = 10;", "MAX", "const", ["rust:const"]],
    ["impl User { const MAX: u32 = 10; }", "User.MAX", "const", ["rust:const"]],
    ["static mut N: u32 = 0;", "N", "variable", ["rust:static"]],
    ["mod util { }", "util", "namespace", ["rust:module"]],
    [
      'extern "C" { fn ext(); }',
      "ext",
      "function",
      ["rust:function", "rust:extern-block", AMBIENT_DECLARATION_DERIVED_BY],
    ],
  ])("%s is %s, a %s", async (source, qname, kind, derivedBy) => {
    const symbol = await symbolNamed(rust(source), qname)
    expect({ kind: symbol.kind, derivedBy: symbol.derivedBy }).toEqual({ kind, derivedBy })
  })

  it("names an inline module's items and impl methods under it", async () => {
    const source = rust(
      "mod util {",
      "  pub fn help() {}",
      "  pub struct Cache;",
      "  impl Cache { pub fn get(&self) {} }",
      "  mod deep { fn inner() {} }",
      "}",
    )
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual([
      "util",
      "util.Cache",
      "util.Cache.get",
      "util.deep",
      "util.deep.inner",
      "util.help",
    ])
  })

  it("names a raw identifier by what it names, without its r#", async () => {
    const source = rust(
      "struct Reader;",
      "impl Reader { fn r#async() -> Self { Reader } }",
      "mod r#impl { pub fn r#try() {} }",
    )
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual([
      "Reader",
      "Reader.async",
      "impl",
      "impl.try",
    ])
  })

  it("names the methods of an impl whose type a path from crate, self or super writes under that type", async () => {
    const source = rust(
      "pub struct Foo;",
      "pub trait Named {}",
      "mod m {",
      "  pub struct Bar;",
      "  impl super::Foo { pub fn from_m(&self) {} }",
      "  impl self::Bar { pub fn from_self(&self) {} }",
      "  impl super::Named for super::Foo {}",
      "}",
      "impl crate::Foo { fn from_crate(&self) {} }",
      "impl crate::models::User { fn from_models(&self) {} }",
    )

    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual([
      "Foo",
      "Foo.from_crate",
      "Foo.from_m",
      "Named",
      "m",
      "m.Bar",
      "m.Bar.from_self",
      "models.User.from_models",
    ])
    expect((await symbolNamed(source, "Foo")).interfaces).toEqual(["Named"])
  })

  it("names a blanket impl's methods the trait's, apart for each trait", async () => {
    const source = rust(
      "pub trait Describe { fn describe(&self) -> String; }",
      'impl<T: Debug> Describe for T { fn describe(&self) -> String { format!("{:?}", self) } }',
      "impl<T: Clone> X for T { fn go(&self) {} }",
      "impl<T: Copy> Y for &T { fn go(&self) {} }",
    )

    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual([
      "Describe",
      "Describe.describe",
      "X.go",
      "Y.go",
    ])
    expect((await symbolNamed(source, "Describe.describe")).derivedBy).toContain(
      "rust:declaration-merged",
    )
  })

  it("names nothing for a module another file holds, an item inside a function, or a macro", async () => {
    const source = rust(
      "mod models;",
      "macro_rules! square { ($x:expr) => { $x * $x }; }",
      "fn outer() {",
      "  fn nested() {}",
      "  struct Local;",
      "  nested();",
      "}",
    )
    expect((await symbolsOf(source)).map((symbol) => symbol.name)).toEqual(["outer"])
  })

  it("folds an inherent method and a trait's method of one name into one Symbol, led by the first", async () => {
    const source = rust(
      "impl User { fn name(&self) -> &str { &self.n } }",
      "",
      "impl Named for User { fn name(&self) -> &str { &self.n } }",
    )
    const symbol = await symbolNamed(source, "User.name")
    expect(symbol.derivedBy).toEqual(["rust:method", "rust:trait-impl", "rust:declaration-merged"])
    expect(symbol.source.startLine).toBe(1)
    expect(
      symbol.mergedDeclarations?.map((declaration) => declaration.fullNode.startPosition.row),
    ).toEqual([2])
  })

  it.each([
    [
      "a struct above it",
      rust(
        "#[derive(Clone, Debug)]",
        "pub struct Config { pub port: u16 }",
        "#[allow(non_snake_case)]",
        "pub fn Config(port: u16) -> Config { load(port) }",
        "impl Named for Config {}",
      ),
      "Config",
      ["rust:function", "rust:struct", "merged-kind:class", "rust:declaration-merged"],
      { startLine: 3, decorators: ["derive", "allow"], interfaces: ["Named"] },
    ],
    [
      "a module above it",
      rust("pub mod util { pub const X: u32 = 3; }", "fn util() -> u32 { helper() }"),
      "util",
      ["rust:function", "rust:module", "merged-kind:namespace", "rust:declaration-merged"],
      { startLine: 2, decorators: [], interfaces: undefined },
    ],
    [
      "a module below it",
      rust("fn util() -> u32 { helper() }", "pub mod util { pub const X: u32 = 3; }"),
      "util",
      ["rust:function", "rust:module", "merged-kind:namespace", "rust:declaration-merged"],
      { startLine: 1, decorators: [], interfaces: undefined },
    ],
  ])(
    "leads with the function where %s has its name",
    async (_label, source, name, derivedBy, lead) => {
      const symbol = await symbolNamed(source, name)

      expect(symbol.kind).toBe("function")
      expect(symbol.derivedBy).toEqual(derivedBy)
      expect(symbol.signature).not.toBeNull()
      expect({
        startLine: symbol.source.startLine,
        decorators: symbol.decorators.map((decorator) => decorator.name),
        interfaces: symbol.interfaces,
      }).toEqual(lead)
    },
  )

  it("leads with a constant where a module has its name", async () => {
    const source = rust("mod limits { pub fn read() {} }", "const limits: u32 = 3;")

    expect(await symbolNamed(source, "limits")).toMatchObject({
      kind: "const",
      derivedBy: ["rust:const", "rust:module", "merged-kind:namespace", "rust:declaration-merged"],
    })
  })

  it.each([
    ["pub mod util { fn a() {} }", "fn util() {}", "public"],
    ["fn util() {}", "pub(crate) mod util { fn a() {} }", "internal"],
    ["mod util { fn a() {} }", "pub fn util() {}", "public"],
    ["mod util { fn a() {} }", "fn util() {}", "private"],
  ])("is seen as far as the widest of `%s` and `%s`", async (first, second, visibility) => {
    expect(await symbolNamed(rust(first, second), "util")).toMatchObject({ visibility })
  })
})

describe("visibility", () => {
  it.each([
    ["pub fn f() {}", "f", "public"],
    ["pub(crate) fn f() {}", "f", "internal"],
    ["pub(super) fn f() {}", "f", "internal"],
    ["pub(in crate::a) fn f() {}", "f", "internal"],
    ["pub(self) fn f() {}", "f", "private"],
    ["fn f() {}", "f", "private"],
    ["pub trait T { fn m(&self); }", "T.m", "public"],
    ["trait T { fn m(&self); }", "T.m", "private"],
    ["impl Display for User { fn fmt(&self) {} }", "User.fmt", "public"],
    ["impl User { fn save(&self) {} }", "User.save", "private"],
    ["impl User { pub fn save(&self) {} }", "User.save", "public"],
  ])("%s gives %s %s", async (source, qname, visibility) => {
    expect((await symbolNamed(rust(source), qname)).visibility).toBe(visibility)
  })
})

describe("attributes", () => {
  it("reads each attribute above an item as a decorator, and ranges the item from the first", async () => {
    const source = rust(
      "#[tokio::main]",
      "#[derive(Debug, Clone)]",
      '#[path = "a.rs"]',
      "#[inline]",
      "async fn main() {}",
    )
    const symbol = await symbolNamed(source, "main")
    expect(symbol.decorators).toEqual([
      {
        name: "main",
        qualifier: "tokio",
        raw: "tokio::main",
        arguments: [],
        boundary: false,
        line: 1,
      },
      {
        name: "derive",
        raw: "derive(Debug, Clone)",
        arguments: ["Debug", "Clone"],
        boundary: false,
        line: 2,
      },
      { name: "path", raw: 'path = "a.rs"', arguments: ['"a.rs"'], boundary: false, line: 3 },
      { name: "inline", raw: "inline", arguments: [], boundary: false, line: 4 },
    ])
    expect([symbol.source.startLine, symbol.source.endLine]).toEqual([1, 5])
  })
})

describe("what a type says about itself", () => {
  it("lists a struct's fields by name, a tuple struct's by position", async () => {
    const named = await symbolNamed(rust("struct User { pub id: u32, name: String }"), "User")
    const tuple = await symbolNamed(rust("struct Pair(pub f64, Vec<u8>);"), "Pair")
    expect(named.fields).toEqual([
      { name: "id", text: "pub id: u32" },
      { name: "name", text: "name: String" },
    ])
    expect(tuple.fields).toEqual([
      { name: "0", text: "pub f64" },
      { name: "1", text: "Vec<u8>" },
    ])
  })

  it("lists the traits the file implements for a struct or an enum, once each in order", async () => {
    const source = rust(
      "struct User;",
      "enum Shape { Unit }",
      "impl fmt::Display for User {}",
      "impl Clone for User {}",
      "impl fmt::Display for User {}",
      "impl Shape { fn area(&self) {} }",
      "impl Named for Shape {}",
    )
    expect((await symbolNamed(source, "User")).interfaces).toEqual(["fmt.Display", "Clone"])
    expect((await symbolNamed(source, "Shape")).interfaces).toEqual(["Named"])
  })

  it("lists the traits implemented across inline modules in the order written", async () => {
    const source = rust(
      "struct User;",
      "mod a { mod b { impl First for super::super::User {} } impl Second for super::User {} }",
      "impl Third for User {}",
    )
    expect((await symbolNamed(source, "User")).interfaces).toEqual(["First", "Second", "Third"])
  })

  it("lists a trait's supertraits and follows no superclass", async () => {
    const symbol = await symbolNamed(rust("trait Shape: Display + Clone + 'static {}"), "Shape")
    expect(symbol.interfaces).toEqual(["Display", "Clone"])
    expect(symbol.superclass).toBeUndefined()
  })
})

describe("what a value says about itself", () => {
  it.each<[string, Record<string, unknown>]>([
    ["static CACHE: Lazy<Cache> = Lazy::new(Cache::new);", { valueType: "Cache" }],
    ["static REPO: Repo = Repo::EMPTY;", { valueType: "Repo" }],
    ["static N: u32 = 0;", {}],
    ["static POOL: OnceCell<Pool> = OnceCell::new();", { valueType: "OnceCell" }],
    ["static ID: u32 = next_id();", { valueCall: { target: "next_id", line: 1 } }],
    ["const MAX: u32 = 10;", {}],
  ])("%s gives %j", async (source, expected) => {
    const [symbol] = await symbolsOf(rust(source))
    expect({
      ...(symbol?.valueType === undefined ? {} : { valueType: symbol.valueType }),
      ...(symbol?.valueCall === undefined ? {} : { valueCall: symbol.valueCall }),
    }).toEqual(expected)
  })

  it("runs a value that calls, holds a closure or a block as the body, and keeps any other as a rule", async () => {
    const source = rust(
      "const A: u32 = compute();",
      "const B: fn() -> u32 = || 1;",
      "const C: u32 = { 1 + 2 };",
      'const D: &[&str] = &["a", "b"];',
      "static E: Vec<u8> = vec![];",
    )
    const bodies = (await symbolsOf(source)).map((symbol) => [
      symbol.name,
      symbol.bodyNode?.text ?? null,
    ])
    expect(bodies).toEqual([
      ["A", "compute()"],
      ["B", "|| 1"],
      ["C", "{ 1 + 2 }"],
      ["D", null],
      ["E", "vec![]"],
    ])
    expect(await rulesOf(source, "D")).toEqual([
      expect.objectContaining({ type: "value", expr: '&["a", "b"]', line: 4 }),
    ])
  })
})
