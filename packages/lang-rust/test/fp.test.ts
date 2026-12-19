import { describe, expect, it } from "vitest"
import { langRustManifest } from "../src/index"
import { rust, symbolNamed, symbolsOf } from "./fixtures/rust"

describe("an enum as an algebraic data type", () => {
  it.each([
    ["enum Color { Red, Green = 2 }", "fp:adt:enum"],
    ["enum Wrapper { Value(u32) }", "fp:adt:product"],
    ["enum Point { At { x: i32, y: i32 } }", "fp:adt:product"],
    ["enum Shape { Circle(f64), Unit }", "fp:adt:sum"],
    ["enum Shape { Circle(f64), Rect { w: f64 } }", "fp:adt:sum"],
    ["enum Never {}", "fp:adt:sum"],
    ["enum Empty { Unit(), Named {} }", "fp:adt:enum"],
  ])("%s is %s", async (source, extKind) => {
    const [symbol] = await symbolsOf(rust(source))
    expect(symbol?.extKind).toBe(extKind)
  })
})

describe("a function's effect wrapper", () => {
  it.each([
    ["async fn f() -> u32 { 1 }", "fp:effect:future"],
    ["fn f() -> impl Future<Output = u32> { async { 1 } }", "fp:effect:future"],
    ["fn f() -> impl std::future::Future<Output = u32> + Send { async { 1 } }", "fp:effect:future"],
    ["fn f() -> Pin<Box<dyn Future<Output = u32> + Send>> { todo!() }", "fp:effect:future"],
    ["fn f() -> BoxFuture<'static, u32> { todo!() }", "fp:effect:future"],
    ["fn f() -> impl IntoFuture<Output = u32> { todo!() }", "fp:effect:future"],
    ["fn f() -> impl Stream<Item = u32> { todo!() }", "fp:effect:stream"],
    ["fn f() -> BoxStream<'static, u32> { todo!() }", "fp:effect:stream"],
    ["fn f() -> Box<u32> { todo!() }", null],
    ["fn f() -> Result<u32, Error> { todo!() }", null],
  ])("%s is %s", async (source, extKind) => {
    expect((await symbolNamed(rust(source), "f")).extKind).toBe(extKind)
  })

  it("takes precedence over a match its body is", async () => {
    const source = rust(
      "enum Shape { Circle(f64), Unit }",
      "async fn area(s: Shape) -> f64 {",
      "  match s { Shape::Circle(r) => r, Shape::Unit => 0.0 }",
      "}",
    )
    expect((await symbolNamed(source, "area")).extKind).toBe("fp:effect:future")
  })
})

describe("a function whose body is a match", () => {
  const SHAPE = "enum Shape { Circle(f64), Square(f64), Unit }"

  it.each([
    [
      "every variant of an enum the module declares",
      "fn f(s: Shape) -> f64 { match s { Shape::Circle(r) => r, Shape::Square(a) => a, Shape::Unit => 0.0 } }",
      "fp:match:exhaustive",
    ],
    [
      "every variant through `Self` in its impl",
      "impl Shape { fn f(&self) -> f64 { match self { Self::Circle(r) => *r, Self::Square(a) => *a, Self::Unit => 0.0 } } }",
      "fp:match:exhaustive",
    ],
    [
      "every variant, two in one arm",
      "fn f(s: Shape) -> bool { match s { Shape::Circle(_) | Shape::Square(_) => true, Shape::Unit => false } }",
      "fp:match:exhaustive",
    ],
    [
      "both of Option's",
      "fn f(o: Option<u32>) -> u32 { match o { Some(n) => n, None => 0 } }",
      "fp:match:exhaustive",
    ],
    [
      "both of Result's",
      "fn f(r: Result<u32, E>) -> u32 { match r { Ok(n) => n, Err(_) => 0 } }",
      "fp:match:exhaustive",
    ],
    [
      "a variant left out",
      "fn f(s: Shape) -> f64 { match s { Shape::Circle(r) => r, Shape::Unit => 0.0 } }",
      "fp:match",
    ],
    [
      "an arm that catches all",
      "fn f(s: Shape) -> f64 { match s { Shape::Circle(r) => r, _ => 0.0 } }",
      "fp:match",
    ],
    [
      "a guarded arm",
      "fn f(s: Shape) -> f64 { match s { Shape::Circle(r) if r > 0.0 => r, Shape::Circle(r) => -r, Shape::Square(a) => a, Shape::Unit => 0.0 } }",
      "fp:match",
    ],
    ["values rather than variants", "fn f(n: u8) -> u8 { match n { 0 => 1, _ => 2 } }", "fp:match"],
  ])("naming %s is %s", async (_, body, extKind) => {
    const symbols = await symbolsOf(rust(SHAPE, body))
    const callable = symbols.find((symbol) => symbol.name === "f" || symbol.name === "Shape.f")
    expect(callable?.extKind).toBe(extKind)
  })

  it.each([
    ["an enum a `use` brings in", "fp:match", "use other::Shape;"],
    [
      "either of two enums of the name",
      "fp:match",
      "#[cfg(unix)] enum Shape { A, B }\n#[cfg(not(unix))] enum Shape { A, B, C }",
    ],
    [
      "an enum beside a function of its name",
      "fp:match:exhaustive",
      "enum Shape { A, B }\nfn Shape() {}",
    ],
  ])("naming every variant of %s is %s", async (_, extKind, declarations) => {
    const body = "fn f(s: Shape) -> u8 { match s { Shape::A => 1, Shape::B => 2 } }"
    expect((await symbolNamed(rust(declarations, body), "f")).extKind).toBe(extKind)
  })

  it("is none for a body that holds more than the match", async () => {
    const source = rust(
      SHAPE,
      "fn f(s: Shape) -> f64 {",
      "  log();",
      "  match s { Shape::Circle(r) => r, Shape::Square(a) => a, Shape::Unit => 0.0 }",
      "}",
    )
    expect((await symbolNamed(source, "f")).extKind).toBeNull()
  })
})

describe("the vocabulary the manifest declares", () => {
  it("declares every value the plugin writes, and the effect prefix", async () => {
    const source = rust(
      "enum A { X } enum B { X(u8) } enum C { X(u8), Y }",
      "async fn d() {}",
      "fn e() -> impl Stream<Item = u8> { todo!() }",
      "fn f(a: A) -> u8 { match a { A::X => 1 } }",
      "fn g(n: u8) -> u8 { match n { _ => 1 } }",
    )
    const declared = new Set(langRustManifest.provides.extKinds.map((extKind) => extKind.id))
    const prefixes = langRustManifest.provides.extKindPrefixes ?? []
    const written = (await symbolsOf(source)).flatMap((symbol) =>
      symbol.extKind === null ? [] : [symbol.extKind],
    )

    expect(written).toHaveLength(7)
    for (const extKind of written) {
      expect(
        declared.has(extKind) || prefixes.some((prefix) => extKind.startsWith(`${prefix}:`)),
      ).toBe(true)
    }
  })
})
