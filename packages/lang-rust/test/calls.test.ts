import { describe, expect, it } from "vitest"
import { callsOf, callTo, rust, walkOf } from "./fixtures/rust"

const BODY_LINE = 11

function caller(...body: string[]): string {
  return rust(
    "use crate::models::{Repo, User};",
    "use sqlx::query;",
    "",
    "struct Options { path: &'static str, retries: u32 }",
    "struct Meters(f64);",
    "enum Shape { Circle(f64), Unit }",
    "",
    "fn make() -> Repo { todo!() }",
    "",
    "fn caller(items: Vec<Repo>, p: &Repo, boxed: Box<dyn Store>, n: u32) {",
    ...body.map((line) => `  ${line}`),
    "}",
  )
}

async function targetsOf(...body: string[]): Promise<string[]> {
  return (await callsOf(caller(...body), "caller")).map((call) => call.target)
}

describe("the target a call is recorded under", () => {
  it.each([
    ["f();", "f"],
    ["a::b::f();", "a.b.f"],
    ["User::new();", "User.new"],
    ["crate::db::query();", "crate.db.query"],
    ["super::go();", "super.go"],
    ["self::helper();", "helper"],
    ["self::models::count();", "models.count"],
    ["::serde_json::to_string(&n);", "::serde_json.to_string"],
    ["p.db.exec();", "p.db.exec"],
    ["make().save();", "make.save"],
    ["make()?.save();", "make.save"],
    ["make().await.save();", "make.save"],
    ["make().unwrap().save();", "make.unwrap.save"],
    ["items[0].save();", "items.<computed>.save"],
    ["(|| 1)();", "<computed>"],
    ["(self.f)();", "<computed>"],
    ["(self.f)().save();", "<computed>.save"],
    ["(helper)();", "helper"],
    ["parse::<u32>(n);", "parse"],
    ["Vec::<u8>::with_capacity(n);", "Vec.with_capacity"],
    ['println!("{}", n);', "println!"],
    ['sqlx::query!("select 1");', "sqlx.query!"],
    ["Meters(1.0);", "Meters"],
    ["User { id: 1 }.save();", "User.save"],
  ])("%s is %s", async (call, target) => {
    expect(await targetsOf(call)).toContain(target)
  })

  it.each([
    "let a = Some(n);",
    "let a: Result<u32, ()> = Ok(n);",
    "let a: Result<(), u32> = Err(n);",
    "let a = Shape::Circle(1.0);",
    "let a = Shape::Unit;",
  ])("records no call for the constructor of %s", async (construction) => {
    expect(await targetsOf(construction)).toEqual([])
  })

  it("names the impl's own function by its type through `Self`", async () => {
    const source = rust(
      "impl User {",
      "  fn new() -> Self { todo!() }",
      "  fn copy() { Self::new(); }",
      "}",
    )
    expect(await callTo(source, "User.copy", "User.new")).toMatchObject({ receiverType: "User" })
  })

  it.each([
    ["help();", "util.help"],
    ["self::help();", "util.help"],
  ])("names an inline module's own item through %s", async (call, target) => {
    const source = rust("mod util {", "  fn help() {}", `  fn run() { ${call} }`, "}")
    expect((await callsOf(source, "util.run")).map((recorded) => recorded.target)).toEqual([target])
  })

  it("names what a path from self or super reaches two inline modules in", async () => {
    const source = rust(
      "fn helper() {}",
      "mod a {",
      "  pub fn f() {}",
      "  pub mod b {",
      "    fn h() {}",
      "    pub fn g() { super::f(); super::super::helper(); self::h(); super::super::super::x(); }",
      "  }",
      "}",
    )

    expect((await callsOf(source, "a.b.g")).map((recorded) => recorded.target)).toEqual([
      "a.f",
      "helper",
      "a.b.h",
      "super.x",
    ])
  })

  it("records a call through a called receiver with the call it was made on", async () => {
    const call = await callTo(caller("make()?.save();"), "caller", "make.save")

    expect(call).toMatchObject({
      dynamicReceiver: true,
      receiverCall: { target: "make", line: BODY_LINE },
    })
  })

  it("records an awaited call as one", async () => {
    expect(await callTo(caller("fetch().await;"), "caller", "fetch")).toMatchObject({
      inAwait: true,
    })
  })

  it.each([
    ["q.filter", ["order", "first"]],
    ["q.filter.order", ["first"]],
    ["q.filter.order.first", undefined],
  ])("records the members called down a chain on %s", async (target, chained) => {
    const source = caller("let q = query();", "q.filter(1).order().first();")

    expect((await callTo(source, "caller", target)).chainedCalls).toEqual(chained)
  })
})

describe("what a call's receiver is known to be", () => {
  it.each([
    ["p.save();", "p.save", "Repo"],
    ["boxed.get();", "boxed.get", "Store"],
    ["let r = User { id: 1 };\n  r.save();", "r.save", "User"],
    ["let r: User = load();\n  r.save();", "r.save", "User"],
    ["let r = Meters(1.0);\n  r.value();", "r.value", "Meters"],
    ["let s = Shape::Circle(1.0);\n  s.area();", "s.area", "Shape"],
    ["let s = Shape::Unit;\n  s.area();", "s.area", "Shape"],
  ])("%j carries the receiver type of %s, %s", async (body, target, type) => {
    expect((await callTo(caller(body), "caller", target)).receiverType).toBe(type)
  })

  it("reads `self` as the impl's type, and a field as the type the struct declares for it", async () => {
    const source = rust(
      "struct Service { repo: Repo, cache: Arc<Cache> }",
      "impl Service {",
      "  fn run(&self) {",
      "    self.close();",
      "    self.repo.save();",
      "    self.cache.get();",
      "  }",
      "}",
    )

    expect((await callTo(source, "Service.run", "self.close")).receiverType).toBe("Service")
    expect((await callTo(source, "Service.run", "self.repo.save")).receiverType).toBe("Repo")
    expect((await callTo(source, "Service.run", "self.cache.get")).receiverType).toBe("Cache")
  })

  it.each([
    ["let r = make();", { target: "make", line: BODY_LINE }],
    ["let r = make()?;", { target: "make", line: BODY_LINE }],
    ["let r = make().await;", { target: "make", line: BODY_LINE }],
    ["let r = make().unwrap();", { target: "make", line: BODY_LINE }],
    ['let r = make().expect("a repo");', { target: "make", line: BODY_LINE }],
  ])("a local bound by %s carries the call it holds", async (binding, site) => {
    const source = caller(binding, "r.save();")

    expect((await callTo(source, "caller", "r.save")).receiverCall).toEqual(site)
  })

  it.each([
    ["fn caller<T: Store>(t: T) { t.get(); }", "t.get"],
    ["fn caller(t: u32) { t.get(); }", "t.get"],
    ["fn caller(t: String) { t.get(); }", "t.get"],
    ["fn caller(t: crate::Repo) { t.get(); }", "t.get"],
  ])("names no type for %s", async (source, target) => {
    expect((await callTo(rust(source), "caller", target)).receiverType).toBeUndefined()
  })
})

describe("what binds a call's head", () => {
  it.each([
    ["User::new();", "User.new", { importedReceiver: true }],
    ['query!("a");', "query!", {}],
    ['sqlx::query!("a");', "sqlx.query!", { unboundHead: true }],
    ["p.save();", "p.save", { localHead: true }],
    ["for r in items {\n    r.save();\n  }", "r.save", { localHead: true }],
    ["if let Some(r) = items.first() {\n    r.save();\n  }", "r.save", { localHead: true }],
    ["if let Some(r) = o && r.save() {}", "r.save", { localHead: true }],
    ["let f = |r: Repo| r.save();", "r.save", { localHead: true }],
    ["if let r @ Some(_) = o {\n    r.save();\n  }", "r.save", { localHead: true }],
    ["let Point { r, .. } = o;\n  r.save();", "r.save", { localHead: true }],
    ["let Point { x: r, .. } = o;\n  r.save();", "r.save", { localHead: true }],
    ["match o {\n    A(r) | B { r } => r.save(),\n  }", "r.save", { localHead: true }],
    ['println!("a");', "println!", { unboundHead: true }],
    ["Box::new(n);", "Box.new", { unboundHead: true }],
    ["String::from(n);", "String.from", { unboundHead: true }],
    ["drop(n);", "drop", { unboundHead: true }],
    ["helper();", "helper", {}],
  ])("%j records %s with %j", async (body, target, flags) => {
    const call = await callTo(caller(body), "caller", target)

    expect({
      importedReceiver: call.importedReceiver,
      localHead: call.localHead,
      unboundHead: call.unboundHead,
    }).toEqual({
      importedReceiver: undefined,
      localHead: undefined,
      unboundHead: undefined,
      ...flags,
    })
  })

  it("reads a name a `let` declares after the call as the module's", async () => {
    const source = caller("helper();", "let helper = || 1;", "helper();")
    const calls = (await callsOf(source, "caller")).filter((call) => call.target === "helper")

    expect(calls.map((call) => call.localHead)).toEqual([undefined, true])
  })
})

describe("a call's arguments", () => {
  it("reads each literal argument's value", async () => {
    const call = await callTo(
      caller('send("/users", r"raw\\d", "a\\tb", b"bytes", \'c\', 3, 0x1F, 2.5, true, n);'),
      "caller",
      "send",
    )

    expect(call).toMatchObject({
      argumentCount: 10,
      literalArgs: ["/users", "raw\\d", "a\tb", "bytes", "c", "3", "0x1F", "2.5", "true", null],
    })
  })

  it("reads a macro's argument where it is one token", async () => {
    const call = await callTo(caller('query!("select 1", n);'), "caller", "query!")

    expect(call.literalArgs).toEqual(["select 1", null])
  })

  it("reads a struct literal argument by each field's name, and none with a base", async () => {
    const call = await callTo(
      caller(
        'send(Options { path: "/users", retries: 2 }, &Options { path: "/a", ..Options::default() });',
      ),
      "caller",
      "send",
    )

    expect(call.objectArgs).toEqual([{ path: "/users", retries: "2" }, null])
  })
})

describe("the calls a body holds", () => {
  it("holds the calls of a closure and an async block written inside it", async () => {
    const source = caller(
      "let f = || hidden();",
      "let fut = async { awaited().await };",
      "std::process::exit(1);",
    )

    expect((await callsOf(source, "caller")).map((call) => call.target).sort()).toEqual([
      "awaited",
      "hidden",
      "std.process.exit",
    ])
  })
})

describe("the functions a call is handed by path", () => {
  it.each([
    ["a function", "items.iter().map(make);", ["make"]],
    ["a module's function", "items.iter().map(util::parse);", ["util.parse"]],
    ["an associated function", "items.iter().map(User::new);", ["User.new"]],
    ["one given its type arguments", "items.iter().map(parse::<u32>);", ["parse"]],
    ["one borrowed", "go(&make);", ["make"]],
    ["an array's and a tuple's element", "go([make], (parse, 1));", ["make", "parse"]],
    ["a struct literal's field", "go(Config { run: make, n: 1 });", ["make"]],
    ["what a variant holds", "go(Some(make));", ["make"]],
    ["one cast", "go(make as usize);", ["make"]],
    ["each branch of an `if`", "go(if n > 1 { make } else { parse });", ["make", "parse"]],
    ["each arm of a `match`", "go(match n { 1 => make, _ => { parse } });", ["make", "parse"]],
    ["the end of a block", "go(unsafe { make });", ["make"]],
    ["a field, which names no function", "go(p.run);", []],
    ["a parameter", "go(n);", []],
    ["what a call gives back", "go(make());", []],
    ["a macro's tokens", "println!(make);", []],
    ["a literal", 'go("make", 1);', []],
  ])("are read from %s", async (_, body, targets) => {
    const { passed } = await walkOf(caller(body), "caller")
    expect((passed ?? []).map(({ target }) => target)).toEqual(targets)
  })
})
