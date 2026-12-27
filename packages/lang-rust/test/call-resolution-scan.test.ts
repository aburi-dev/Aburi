import { callEdges, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { rust, scanWithoutWarnings } from "./fixtures/rust"

const workspace = useScratchWorkspace("rust-call-resolution")

const CARGO = '[package]\nname = "app"\nversion = "0.1.0"\nedition = "2021"\n'

const MODELS = rust(
  "pub struct User { pub id: u32 }",
  "",
  "impl User {",
  "  pub fn new(id: u32) -> Self { User { id } }",
  "  pub fn save(&self) -> bool { persist(self.id) }",
  "}",
  "",
  "pub fn count() -> u32 { tally() }",
)

async function scanOf(files: Record<string, string>): Promise<IR> {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  return scanWithoutWarnings(workspace.root)
}

async function edgesFrom(files: Record<string, string>): Promise<string[]> {
  return callEdges(await scanOf(files))
}

describe("a call within a file", () => {
  it.each([
    ["a function", "fn helper() -> u32 { tally() }", "helper();", "rs:src/lib.rs#helper"],
    [
      "an inline module's item",
      "mod util { pub fn help() -> u32 { tally() } }",
      "util::help();",
      "rs:src/lib.rs#util.help",
    ],
    [
      "an associated function",
      "struct Repo; impl Repo { fn open() -> Self { make() } }",
      "Repo::open();",
      "rs:src/lib.rs#Repo.open",
    ],
    [
      "an associated function a raw identifier names",
      "struct Reader; impl Reader { fn r#async() -> Self { make() } }",
      "Reader::r#async();",
      "rs:src/lib.rs#Reader.async",
    ],
  ])("resolves %s", async (_label, declaration, call, target) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust(declaration, `pub fn run() { ${call} }`),
    })

    expect(edges).toEqual([`rs:src/lib.rs#run -> ${target}`])
  })

  it("resolves an inline module's call to its own item and to the file's through super", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust(
        "fn top() -> u32 { tally() }",
        "mod util {",
        "  fn help() -> u32 { tally() }",
        "  pub fn run() { help(); self::help(); super::top(); }",
        "}",
      ),
    })

    expect(edges).toEqual([
      "rs:src/lib.rs#util.run -> rs:src/lib.rs#top",
      "rs:src/lib.rs#util.run -> rs:src/lib.rs#util.help",
      "rs:src/lib.rs#util.run -> rs:src/lib.rs#util.help",
    ])
  })
})

describe("a call through a path from self or super", () => {
  it("resolves at the file's level, and two inline modules in", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust(
        "fn helper() -> u32 { tally() }",
        "pub fn run() { self::helper(); }",
        "mod a {",
        "  pub fn f() -> u32 { tally() }",
        "  pub mod b {",
        "    pub fn g() { super::f(); super::super::helper(); }",
        "  }",
        "}",
      ),
    })

    expect(edges).toEqual([
      "rs:src/lib.rs#a.b.g -> rs:src/lib.rs#a.f",
      "rs:src/lib.rs#a.b.g -> rs:src/lib.rs#helper",
      "rs:src/lib.rs#run -> rs:src/lib.rs#helper",
    ])
  })
})

describe("a call into another module of the crate", () => {
  it.each([
    ["use crate::models::User;", "User::new(1);", "User.new"],
    ["use crate::models::{self};", "models::count();", "count"],
    ["use crate::models::{self as m};", "m::count();", "count"],
    ["use crate::models::User as Person;", "Person::new(1);", "User.new"],
    ["use self::models::count;", "count();", "count"],
    ["", "crate::models::count();", "count"],
    ["", "models::count();", "count"],
  ])("resolves through %j and %s", async (spec, call, target) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust("mod models;", spec, `pub fn run() { ${call} }`),
    })

    expect(edges).toContain(`rs:src/lib.rs#run -> rs:src/models.rs#${target}`)
  })

  it("resolves into a module a raw identifier names, held by the file of its name", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/impl.rs": MODELS,
      "src/lib.rs": rust("mod r#impl;", "use crate::r#impl::count;", "pub fn run() { count(); }"),
    })

    expect(edges).toContain("rs:src/lib.rs#run -> rs:src/impl.rs#count")
  })

  it("resolves a module of a directory, through super from a nested file", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust("mod api;", "fn top() -> u32 { tally() }"),
      "src/api/mod.rs": rust("mod users;", "pub fn route() -> u32 { tally() }"),
      "src/api/users.rs": rust("pub fn list() { super::route(); super::super::top(); }"),
    })

    expect(edges).toEqual([
      "rs:src/api/users.rs#list -> rs:src/api/mod.rs#route",
      "rs:src/api/users.rs#list -> rs:src/lib.rs#top",
    ])
  })
})

describe("a call through a glob or a re-export", () => {
  it("resolves what use super::* brings into an inline module, and leaves what a glob brings from another file unresolved", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust("mod api;"),
      "src/api/mod.rs": rust("mod users;", "pub fn route() -> u32 { tally() }"),
      "src/api/users.rs": rust(
        "use super::*;",
        "pub fn list() { route(); }",
        "#[cfg(test)]",
        "mod tests {",
        "  use super::*;",
        "  fn lists() { list(); }",
        "}",
      ),
    })

    expect(edges).toEqual(["rs:src/api/users.rs#tests.lists -> rs:src/api/users.rs#list"])
  })

  it("resolves a name the crate's root re-exports by pub use, one by one or by a glob", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust(
        "mod models;",
        "mod service;",
        "pub use models::User;",
        "pub use models::*;",
      ),
      "src/service.rs": rust(
        "use crate::{count, User};",
        "pub fn run() { User::new(1); count(); }",
      ),
    })

    expect(edges).toEqual([
      "rs:src/service.rs#run -> rs:src/models.rs#User.new",
      "rs:src/service.rs#run -> rs:src/models.rs#count",
    ])
  })
})

describe("a call in a Rust 2015 crate", () => {
  it("reads a use path and a path from the crates' root from the crate's root", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": '[package]\nname = "app"\nversion = "0.1.0"\n',
      "src/models.rs": MODELS,
      "src/lib.rs": rust("mod models;", "mod service;"),
      "src/service.rs": rust(
        "use models::User;",
        "pub fn run() { User::new(1); ::models::count(); }",
      ),
    })

    expect(edges).toEqual([
      "rs:src/service.rs#run -> rs:src/models.rs#User.new",
      "rs:src/service.rs#run -> rs:src/models.rs#count",
    ])
  })
})

describe("a call through a value's type", () => {
  it.each([
    ["a parameter", "pub fn run(u: &User) { u.save(); }"],
    ["a constructed local", "pub fn run() { let u = User { id: 1 }; u.save(); }"],
    ["a declared local", "pub fn run() { let u: User = load(); u.save(); }"],
    ["a call's result", "pub fn run() { let u = User::new(1); u.save(); }"],
    ["a call's result through ?", "pub fn run() -> Option<()> { let u = find()?; u.save(); None }"],
    ["a chained call", "pub fn run() { User::new(1).save(); }"],
  ])("resolves through %s", async (_label, caller) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust(
        "mod models;",
        "use crate::models::User;",
        "fn find() -> Option<User> { lookup() }",
        caller,
      ),
    })

    expect(edges).toContain("rs:src/lib.rs#run -> rs:src/models.rs#User.save")
  })

  it("resolves through self, a field of the struct, and Self::", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust(
        "mod models;",
        "use crate::models::User;",
        "pub struct Service { user: User }",
        "impl Service {",
        "  fn make() -> Self { build() }",
        "  fn check(&self) -> bool { probe() }",
        "  pub fn run(&self) { self.check(); self.user.save(); Self::make(); }",
        "}",
      ),
    })

    expect(edges).toEqual([
      "rs:src/lib.rs#Service.run -> rs:src/lib.rs#Service.check",
      "rs:src/lib.rs#Service.run -> rs:src/lib.rs#Service.make",
      "rs:src/lib.rs#Service.run -> rs:src/models.rs#User.save",
    ])
  })

  it("resolves a method on an enum's value, and through dyn Trait to its implementer", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": rust(
        "pub trait Area { fn area(&self) -> f64; }",
        "pub enum Shape { Circle(f64), Unit }",
        "impl Area for Shape {",
        "  fn area(&self) -> f64 { match self { Shape::Circle(r) => r * r, Shape::Unit => 0.0 } }",
        "}",
        "pub fn direct() -> f64 { let s = Shape::Circle(1.0); s.area() }",
        "pub fn dynamic(a: &dyn Area) -> f64 { a.area() }",
      ),
    })

    expect(edges).toEqual([
      "rs:src/lib.rs#direct -> rs:src/lib.rs#Shape.area",
      "rs:src/lib.rs#dynamic -> rs:src/lib.rs#Shape.area",
    ])
  })
})

describe("a call through a type or a module that shares its name with a function", () => {
  it.each([
    [
      "a method on a value of the struct",
      rust(
        "pub struct Config { pub port: u16 }",
        "impl Config { pub fn open(&self) -> bool { listen(self.port) } }",
        "pub fn Config(port: u16) -> Config { load(port) }",
        "pub fn run(c: Config) { c.open(); }",
      ),
      ["rs:src/lib.rs#run -> rs:src/lib.rs#Config.open"],
    ],
    [
      "a method on a value of the enum, called through its own name",
      rust(
        "pub enum Mode { Fast, Slow }",
        "impl Mode { pub fn pick() -> Self { choose() } pub fn wait(&self) { sleep() } }",
        "pub fn Mode() -> Mode { Mode::Fast }",
        "pub fn run() { Mode::pick().wait(); }",
      ),
      [
        "rs:src/lib.rs#run -> rs:src/lib.rs#Mode.pick",
        "rs:src/lib.rs#run -> rs:src/lib.rs#Mode.wait",
      ],
    ],
    [
      "a method on a value of the trait, to its one implementer",
      rust(
        "pub trait Named { fn name(&self) -> u32; }",
        "pub struct Config;",
        "impl Named for Config { fn name(&self) -> u32 { read() } }",
        "pub fn Named() -> u32 { tally() }",
        "pub fn Config() -> u32 { tally() }",
        "pub fn run(n: &dyn Named) { n.name(); }",
      ),
      ["rs:src/lib.rs#run -> rs:src/lib.rs#Config.name"],
    ],
    [
      "nothing on a value of the trait with another implementer",
      rust(
        "pub trait Named { fn name(&self) -> u32; }",
        "pub struct Config;",
        "impl Named for Config { fn name(&self) -> u32 { read() } }",
        "pub fn Config() -> u32 { tally() }",
        "pub struct Other;",
        "impl Named for Other { fn name(&self) -> u32 { read() } }",
        "pub fn run(n: &dyn Named) { n.name(); }",
      ),
      [],
    ],
  ])("resolves %s", async (_label, source, edges) => {
    expect(await edgesFrom({ "Cargo.toml": CARGO, "src/lib.rs": source })).toEqual(edges)
  })

  it.each([
    ["a module whose items a macro writes", "pub mod parse { make_parsers!(); }", "parse::expr(1)"],
    [
      "a struct whose method an attribute derives",
      "#[derive(Default)] pub struct parse;",
      "parse::expr(1)",
    ],
  ])("leaves a member of %s to no other file's", async (_label, declaration, call) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/lib.rs": "mod a;\nmod b;\n",
      "src/a.rs": rust(
        declaration,
        "pub fn parse(text: &str) -> u32 { tally() }",
        `pub fn run() { ${call}; }`,
      ),
      "src/b.rs": rust("pub mod parse { pub fn expr(n: u32) -> u32 { tally() } }"),
    })

    expect(edges).toEqual([])
  })
})

describe("a call through a raw identifier", () => {
  it.each<[string, string[], string]>([
    [
      "a method it names",
      [
        "pub struct Reader;",
        "impl Reader { pub fn r#async(&self) -> u32 { make() } }",
        "pub fn run(r: &Reader) { r.r#async(); }",
      ],
      "rs:src/lib.rs#run -> rs:src/lib.rs#Reader.async",
    ],
    [
      "a local it names",
      ["pub fn run() { let r#ref = User::new(1); r#ref.save(); }"],
      "rs:src/lib.rs#run -> rs:src/models.rs#User.save",
    ],
    [
      "a parameter it names",
      ["pub fn run(r#ref: &User) { r#ref.save(); }"],
      "rs:src/lib.rs#run -> rs:src/models.rs#User.save",
    ],
    [
      "a field it names",
      [
        "pub struct Service { r#type: User }",
        "impl Service { pub fn run(&self) { self.r#type.save(); } }",
      ],
      "rs:src/lib.rs#Service.run -> rs:src/models.rs#User.save",
    ],
    [
      "an alias it names",
      ["use crate::models::count as r#try;", "pub fn run() { r#try(); }"],
      "rs:src/lib.rs#run -> rs:src/models.rs#count",
    ],
    [
      "a module alias it names",
      ["use crate::models as r#mod;", "pub fn run() { r#mod::count(); }"],
      "rs:src/lib.rs#run -> rs:src/models.rs#count",
    ],
  ])("resolves through %s", async (_label, lines, edge) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust("mod models;", "use crate::models::User;", ...lines),
    })

    expect(edges).toContain(edge)
  })

  it("resolves into another member's library through an extern crate alias it names", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": '[workspace]\nmembers = ["app", "core-lib"]\n',
      "core-lib/Cargo.toml": '[package]\nname = "core-lib"\n',
      "core-lib/src/lib.rs": rust("pub mod models;"),
      "core-lib/src/models.rs": MODELS,
      "app/Cargo.toml":
        '[package]\nname = "app"\n[dependencies]\ncore-lib = { path = "../core-lib" }\n',
      "app/src/main.rs": rust(
        "extern crate core_lib as r#box;",
        "fn main() { r#box::models::count(); }",
      ),
    })

    expect(edges).toEqual(["rs:app/src/main.rs#main -> rs:core-lib/src/models.rs#count"])
  })
})

describe("a call between packages of a workspace", () => {
  it("resolves into another member's library by its crate name", async () => {
    const edges = await edgesFrom({
      "Cargo.toml": '[workspace]\nmembers = ["app", "core-lib"]\n',
      "core-lib/Cargo.toml": '[package]\nname = "core-lib"\n',
      "core-lib/src/lib.rs": rust("pub mod models;"),
      "core-lib/src/models.rs": MODELS,
      "app/Cargo.toml":
        '[package]\nname = "app"\n[dependencies]\ncore-lib = { path = "../core-lib" }\n',
      "app/src/main.rs": rust(
        "use core_lib::models::User;",
        "fn main() { User::new(1); core_lib::models::count(); }",
      ),
    })

    expect(edges).toEqual([
      "rs:app/src/main.rs#main -> rs:core-lib/src/models.rs#User.new",
      "rs:app/src/main.rs#main -> rs:core-lib/src/models.rs#count",
    ])
  })
})

describe("a call outside the workspace", () => {
  it("is external into the standard library and a registry dependency", async () => {
    const ir = await scanOf({
      "Cargo.toml": `${CARGO}[dependencies]\nserde_json = "1"\n`,
      "src/lib.rs": rust(
        "use std::collections::HashMap;",
        "use serde_json::to_string;",
        'pub fn run() { HashMap::<u8, u8>::new(); to_string(&1); std::fs::read("a"); }',
      ),
    })

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.external).toBe(3)
  })

  it("is external through a dependency a module of the crate shares its name with", async () => {
    const ir = await scanOf({
      "Cargo.toml": `${CARGO}[dependencies]\nconfig = "0.14"\n`,
      "src/lib.rs": rust("mod config;", "mod settings;", "pub fn top() { ::config::load(); }"),
      "src/config.rs": rust("pub fn load() -> u32 { tally() }"),
      "src/settings.rs": rust("pub fn read() { config::load(); ::config::load(); }"),
    })

    expect(callEdges(ir)).toEqual([])
    expect(ir.stats.callResolution?.unresolved.external).toBe(3)
  })
})

describe("a function passed by its path", () => {
  it.each([
    ["an imported function", "xs.into_iter().map(count)", ["rs:src/models.rs#count"]],
    ["an associated function", "xs.into_iter().map(User::new)", ["rs:src/models.rs#User.new"]],
    ["a function of the file", "std::thread::spawn(work)", ["rs:src/lib.rs#work"]],
    ["no function where it is a type's constructor", "xs.into_iter().map(Meters)", []],
  ])("is a call to %s", async (_label, call, targets) => {
    const edges = await edgesFrom({
      "Cargo.toml": CARGO,
      "src/models.rs": MODELS,
      "src/lib.rs": rust(
        "mod models;",
        "use models::{count, User};",
        "pub struct Meters(u32);",
        "fn work() { tally(); }",
        `pub fn run(xs: Vec<u32>) { ${call}; }`,
      ),
    })

    expect(edges).toEqual(targets.map((target) => `rs:src/lib.rs#run -> ${target}`))
  })
})
