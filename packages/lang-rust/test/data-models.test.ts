import { compareShapeMembers } from "@aburi/core"
import { makeExtractionCtx } from "@aburi/test-support"
import type { ShapeMember } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifySymbolDropHint, describeShape } from "../src/index"
import { DEFAULT_PATH, rust, symbolNamed } from "./fixtures/rust"

async function hintOf(source: string, qname: string) {
  const symbol = await symbolNamed(source, qname)
  return classifySymbolDropHint(symbol, makeExtractionCtx(DEFAULT_PATH, source))
}

const member = (name: string, text: string = name): ShapeMember => ({ name, text })

/** The shape as the core records it: in name order, then text order. */
async function shapeOf(source: string, qname: string): Promise<ShapeMember[] | null> {
  const symbol = await symbolNamed(source, qname)
  const shape = describeShape(symbol, makeExtractionCtx(DEFAULT_PATH, source))
  return shape === null ? null : [...shape].sort(compareShapeMembers)
}

describe("the declarations a scan drops", () => {
  it.each([
    ["a struct of fields", rust("struct User {", "  id: u32,", "}"), "User", "pure DTO"],
    ["a tuple struct", rust("struct Meters(f64);"), "Meters", "pure DTO"],
    ["a union", rust("union Bits { i: u32, f: f32 }"), "Bits", "pure DTO"],
    ["a function of no statements", rust("fn f() {", "  // later", "}"), "f", "empty body"],
    [
      "a method of no statements",
      rust("impl Repo { fn close(&self) {} }"),
      "Repo.close",
      "empty body",
    ],
  ])("%s", async (_label, source, qname, reason) => {
    expect(await hintOf(source, qname)).toEqual({ reason, category: "B" })
  })

  it.each([
    ["a unit struct, which only holds methods", rust("struct Service;"), "Service"],
    ["a struct of no fields", rust("struct Service {}"), "Service"],
    ["a function with a statement", rust("fn f() {", "  go1();", "}"), "f"],
    ["a function that gives back a value", rust("fn f() -> u32 { 1 }"), "f"],
    ["a trait's method declared without a body", rust("trait T { fn m(&self); }"), "T.m"],
    ["an enum", rust("enum Shape { Unit }"), "Shape"],
    ["an inline module", rust("mod util {}"), "util"],
    ["a constant", rust("const MAX: u32 = 1;"), "MAX"],
    [
      "a function beside a struct of its name",
      rust("struct Config { port: u16 }", "fn Config(port: u16) -> Config { load(port) }"),
      "Config",
    ],
  ])("keeps %s", async (_label, source, qname) => {
    expect(await hintOf(source, qname)).toBeNull()
  })
})

describe("a data model's shape", () => {
  it("is the struct's where a function of its name leads", async () => {
    const source = rust(
      "struct Config { port: u16 }",
      "fn Config(port: u16) -> Config { load(port) }",
    )

    expect(await shapeOf(source, "Config")).toEqual([member("port", "port: u16")])
  })

  it("is each field as written, from its attributes on, with the type parameters", async () => {
    const source = rust(
      "struct User<T: Clone> {",
      "  /// Which user.",
      "  #[allow(dead_code)]",
      '  #[serde(rename = "id")]',
      "  pub id: u32, // shown",
      "  tags: Vec<T>,",
      "}",
    )

    expect(await shapeOf(source, "User")).toEqual([
      member("<>", "<T: Clone>"),
      member("id", '#[serde(rename = "id")] pub id: u32'),
      member("tags", "tags: Vec<T>"),
    ])
  })

  it("is each field of a tuple struct by position", async () => {
    expect(await shapeOf(rust("struct Pair(#[serde(default)] pub f64, Vec<u8>);"), "Pair")).toEqual(
      [member("0", "#[serde(default)] pub f64"), member("1", "Vec<u8>")],
    )
  })

  it.each([
    ["a struct", "pub struct Order { id: u32 }", [member("id", "id: u32")]],
    ["a union", "union Order { id: u32 }", [member("id", "id: u32")]],
    ["a trait", "trait Order {}", []],
    ["an alias", "type Order = u32;", [member("=", "= u32")]],
  ])(
    "is each attribute above %s, a derive's traits one by one, and what only a tool reads left out",
    async (_label, declaration, members) => {
      const source = rust(
        "/// An order.",
        '#[doc = "An order."]',
        "#[derive(Serialize, Clone)]",
        '#[serde(rename_all = "camelCase")]',
        "#[non_exhaustive]",
        "#[allow(dead_code)]",
        "#[expect(clippy::all)]",
        "#[rustfmt::skip]",
        declaration,
      )

      expect(await shapeOf(source, "Order")).toEqual([
        ...members.filter(({ name }) => name < "@"),
        member("@derive", "#[derive(Clone)]"),
        member("@derive", "#[derive(Serialize)]"),
        member("@non_exhaustive", "#[non_exhaustive]"),
        member("@serde", '#[serde(rename_all = "camelCase")]'),
        ...members.filter(({ name }) => name > "@"),
      ])
    },
  )

  it.each([
    ["an enum", "enum Order { Open }", [member("Open")]],
    ["a unit struct", "struct Order;", []],
  ])("leaves the attributes above %s to its decorators", async (_label, declaration, members) => {
    expect(await shapeOf(rust("#[derive(Clone)]", declaration), "Order")).toEqual(members)
  })

  it("is each variant of an enum as its constructor writes it", async () => {
    const source = rust(
      "enum Shape {",
      '  #[serde(rename = "c")]',
      "  Circle(f64),",
      "  Rect { w: f64, h: f64 },",
      "  Unit = 3,",
      "}",
    )

    expect(await shapeOf(source, "Shape")).toEqual([
      member("Circle", '#[serde(rename = "c")] Circle(f64)'),
      member("Rect", "Rect { w: f64, h: f64 }"),
      member("Unit", "Unit = 3"),
    ])
  })

  it("is each item a trait declares, a provided method without its body", async () => {
    const source = rust(
      "trait Store {",
      "  type Item;",
      "  const LIMIT: usize = 10;",
      "  fn get(&self, id: u32) -> Option<Self::Item>;",
      "  fn all(&self) -> Vec<Self::Item> { vec![] }",
      "}",
    )

    expect(await shapeOf(source, "Store")).toEqual([
      member("Item", "type Item;"),
      member("LIMIT", "const LIMIT: usize = 10;"),
      member("all", "fn all(&self) -> Vec<Self::Item>"),
      member("get", "fn get(&self, id: u32) -> Option<Self::Item>;"),
    ])
  })

  it("is the type an alias names", async () => {
    expect(await shapeOf(rust("type Res<T> = Result<T, Error>;"), "Res")).toEqual([
      member("<>", "<T>"),
      member("=", "= Result<T, Error>"),
    ])
  })

  it("is nothing for a function", async () => {
    expect(await shapeOf(rust("fn f() {}"), "f")).toBeNull()
  })
})
