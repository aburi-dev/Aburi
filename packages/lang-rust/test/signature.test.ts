import { describe, expect, it } from "vitest"
import { rust, symbolNamed } from "./fixtures/rust"

async function signatureOf(source: string, qname: string) {
  const { signature } = await symbolNamed(source, qname)
  if (signature === null) throw new Error(`${qname} has no signature`)
  return signature
}

describe("a function's signature", () => {
  it("names each input by its pattern and types it as written, `self` aside", async () => {
    const signature = await signatureOf(
      rust(
        "impl Repo {",
        "  fn find(&mut self, id: u32, (a, b): (i32, i32), Path(p): Path<String>, _: &str) {}",
        "}",
      ),
      "Repo.find",
    )

    expect(signature).toEqual({
      inputs: [
        { name: "id", type: "u32" },
        { name: "(a, b)", type: "(i32, i32)" },
        { name: "Path(p)", type: "Path<String>" },
        { name: "_", type: "&str" },
      ],
      outputs: [],
      throws: [],
      async: false,
      generator: false,
      receiver: "&mut self",
      receiverName: "self",
      typeParameters: [],
    })
  })

  it.each([
    ["&self", "&self"],
    ["&mut self", "&mut self"],
    ["&'a mut self", "&'a mut self"],
    ["self", "self"],
    ["mut self", "self"],
    ["self: Box<Self>", "self: Box<Self>"],
    ["mut self: Pin<&mut Self>", "self: Pin<&mut Self>"],
  ])("states the receiver %s as %s, and none of its inputs", async (written, receiver) => {
    const signature = await signatureOf(
      rust(`impl<'a> Repo<'a> { fn find(${written}, id: u32) -> Self { todo!() } }`),
      "Repo.find",
    )
    expect(signature).toMatchObject({ receiver, inputs: [{ name: "id", type: "u32" }] })
  })

  it("states no receiver for a function that takes no `self`", async () => {
    const signature = await signatureOf(rust("impl Repo { fn open(path: &str) {} }"), "Repo.open")
    expect(signature).not.toHaveProperty("receiver")
    expect(signature).not.toHaveProperty("receiverName")
  })

  it.each([
    ["fn f() {}", []],
    ["fn f() -> () {}", []],
    ["fn f() -> Result<User, Error> { todo!() }", ["Result<User, Error>"]],
    ["fn f() -> impl Iterator<Item = u8> { todo!() }", ["impl Iterator<Item = u8>"]],
    ["async fn f() -> u32 { 1 }", ["u32"]],
  ])("gives %s the outputs %j", async (source, outputs) => {
    expect((await signatureOf(rust(source), "f")).outputs).toEqual(outputs)
  })

  it("reads a function pointer's type without the names of its parameters", async () => {
    const signature = await signatureOf(
      rust("fn f<F: Into<fn(x: u8)>>(cb: fn(id: i32, _: &str) -> bool, g: fn(u8)) -> fn(x: u8) {}"),
      "f",
    )

    expect(signature.positionalTypes).toEqual([
      { type: "F: Into<fn (x: u8)>", positional: "F: Into<fn (u8)>" },
      { type: "fn (id: i32, _: &str) -> bool", positional: "fn (i32, &str) -> bool" },
      { type: "fn (x: u8)", positional: "fn (u8)" },
    ])
  })

  it("is async for an `async fn` alone", async () => {
    const source = rust("async fn a() {}", "fn b() -> impl Future<Output = ()> { async {} }")
    expect((await signatureOf(source, "a")).async).toBe(true)
    expect((await signatureOf(source, "b")).async).toBe(false)
  })

  it("writes each type parameter as declared, then each `where` predicate", async () => {
    const signature = await signatureOf(
      rust("fn f<'a, T: Clone, const N: usize>(x: &'a T) where T: Copy + Send {}"),
      "f",
    )

    expect(signature.typeParameters).toEqual([
      "'a",
      "T: Clone",
      "const N: usize",
      "where T: Copy + Send",
    ])
  })
})

describe("an enum's signature", () => {
  it("lists each variant as its constructor writes it, sorted by name, with the enum's type parameters", async () => {
    const source = rust(
      "enum Shape<T> {",
      "  Rect { w: T, h: T },",
      "  Circle(T),",
      "  Unit,",
      "  Red = 1,",
      "}",
    )

    expect(await signatureOf(source, "Shape")).toEqual({
      inputs: [],
      outputs: ["Circle(T)", "Rect { w: T, h: T }", "Red = 1", "Unit"],
      throws: [],
      async: false,
      generator: false,
      typeParameters: ["T"],
    })
  })
})

describe("what a call of a function gives back", () => {
  it.each([
    ["fn f() -> User { todo!() }", { type: "User" }],
    ["fn f() -> Result<User, Error> { todo!() }", { type: "User" }],
    ["fn f() -> Option<Box<User>> { todo!() }", { type: "User" }],
    ["fn f() -> Arc<models::User> { todo!() }", { type: "models.User" }],
    ["fn f() -> &'static Config { todo!() }", { type: "Config" }],
  ])("is the named type %s gives back", async (source, returns) => {
    expect((await symbolNamed(rust(source), "f")).returns).toEqual(returns)
  })

  it.each([
    "fn f() -> u32 { 1 }",
    "fn f() -> String { todo!() }",
    "fn f() -> Vec<User> { todo!() }",
    "fn f<T>() -> T { todo!() }",
    "fn f() -> crate::User { todo!() }",
    "fn f() {}",
  ])("is no type for %s", async (source) => {
    expect((await symbolNamed(rust(source), "f")).returns).toBeUndefined()
  })

  it("is the impl's type for an associated function giving back `Self`", async () => {
    const source = rust("impl User { fn new() -> Self { todo!() } }")
    expect((await symbolNamed(source, "User.new")).returns).toEqual({ type: "User" })
  })

  it.each(["Self", "&Self", "&mut Self"])(
    "is the receiver for a method giving back %s",
    async (type) => {
      const source = rust(`impl Builder { fn name(&mut self) -> ${type} { todo!() } }`)
      expect((await symbolNamed(source, "Builder.name")).returns).toEqual({ self: true })
    },
  )

  it("is none for the impl's own type parameter", async () => {
    const source = rust("impl<T> List<T> { fn first(&self) -> T { todo!() } }")
    expect((await symbolNamed(source, "List.first")).returns).toBeUndefined()
  })
})
