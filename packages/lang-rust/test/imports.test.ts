import type { WrittenImportEdge } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { parseSource, rust } from "./fixtures/rust"

async function edgesOf(...lines: string[]): Promise<WrittenImportEdge[]> {
  return (await parseSource(rust(...lines))).imports
}

describe("the import edges a `use` writes", () => {
  it("reads a path's last segment both as an item of the module before it and as a module", async () => {
    expect(await edgesOf("use crate::models::User;")).toEqual([
      { source: "crate::models", symbols: ["User"], line: 1, dynamic: false },
      {
        source: "crate::models::User",
        symbols: "*",
        line: 1,
        dynamic: false,
        namespaceBinding: "User",
      },
    ])
  })

  it("reads each name of a group, `self` and an alias among them", async () => {
    expect(await edgesOf("use crate::models::{self, Repo as R};")).toEqual([
      {
        source: "crate::models",
        symbols: "*",
        line: 1,
        dynamic: false,
        namespaceBinding: "models",
      },
      { source: "crate::models", symbols: ["Repo as R"], line: 1, dynamic: false },
      {
        source: "crate::models::Repo",
        symbols: "*",
        line: 1,
        dynamic: false,
        namespaceBinding: "R",
      },
    ])
  })

  it("binds `self as m` to the module the group is in", async () => {
    expect(await edgesOf("use crate::models::{self as m};")).toEqual([
      { source: "crate::models", symbols: "*", line: 1, dynamic: false, namespaceBinding: "m" },
    ])
  })

  it("reads each name of nested groups from the path written around it, in order", async () => {
    const edges = await edgesOf("use a::{b::{C, d::{E, f::G}}, h::I};")

    expect(
      edges.filter(({ symbols }) => symbols !== "*").map((e) => [e.source, e.symbols]),
    ).toEqual([
      ["a::b", ["C"]],
      ["a::b::d", ["E"]],
      ["a::b::d::f", ["G"]],
      ["a::h", ["I"]],
    ])
  })

  it("binds no name for a glob or `as _`", async () => {
    expect(await edgesOf("use crate::models::*;", "use serde::Serialize as _;")).toEqual([
      { source: "crate::models", symbols: [], line: 1, dynamic: false },
      { source: "serde::Serialize", symbols: [], line: 2, dynamic: false },
    ])
  })

  it("re-exports what a `pub use` names, or every name of its glob", async () => {
    expect(await edgesOf("pub use self::inner::Thing;", "pub(crate) use a::*;")).toEqual([
      {
        source: "self::inner",
        symbols: ["Thing"],
        line: 1,
        dynamic: false,
        reexports: [{ imported: "Thing", exported: "Thing" }],
      },
      {
        source: "self::inner::Thing",
        symbols: "*",
        line: 1,
        dynamic: false,
        namespaceBinding: "Thing",
        reexports: [{ imported: "*", exported: "Thing" }],
      },
      { source: "a", symbols: [], line: 2, dynamic: false, reexportsAll: true },
    ])
  })

  it("reads a `use` inside an inline module from the file's own module, and none into the file", async () => {
    const edges = await edgesOf(
      "mod outer {",
      "  use super::helpers;",
      "  use self::inner::x;",
      "  use super::super::up::Thing;",
      "}",
    )

    expect(edges.map((edge) => [edge.source, edge.symbols])).toEqual([
      ["super::up", ["Thing"]],
      ["super::up::Thing", "*"],
    ])
  })

  it("reads a `use` inside a function as the module's", async () => {
    const edges = await edgesOf("fn f() {", "  use std::fmt::Write;", "}")

    expect(edges.map((edge) => edge.source)).toEqual(["std::fmt", "std::fmt::Write"])
  })
})

describe("the import edges a module writes without a `use`", () => {
  it("reads `mod a;` from the file beside it, re-exported when `pub`, and no inline module", async () => {
    expect(await edgesOf("mod util;", "pub mod api;", "mod inline {}")).toEqual([
      { source: "self::util", symbols: "*", line: 1, dynamic: false, namespaceBinding: "util" },
      {
        source: "self::api",
        symbols: "*",
        line: 2,
        dynamic: false,
        namespaceBinding: "api",
        reexports: [{ imported: "*", exported: "api" }],
      },
    ])
  })

  it("binds an `extern crate` by its alias", async () => {
    expect(await edgesOf("extern crate serde as sd;", "extern crate log;")).toEqual([
      { source: "serde", symbols: "*", line: 1, dynamic: false, namespaceBinding: "sd" },
      { source: "log", symbols: "*", line: 2, dynamic: false, namespaceBinding: "log" },
    ])
  })

  it("binds each module a path from `crate` or `super` passes through, under its dotted spelling", async () => {
    const edges = await edgesOf("fn f() {", "  crate::db::query();", "  super::helpers::go();", "}")

    expect(edges.map((edge) => [edge.source, edge.namespaceBinding])).toEqual([
      ["crate", "crate"],
      ["crate::db", "crate.db"],
      ["super", "super"],
      ["super::helpers", "super.helpers"],
    ])
  })

  it("binds each module a path from a crate's name passes through, where nothing in the file binds the name", async () => {
    const edges = await edgesOf(
      "mod models;",
      "use serde_json as json;",
      "fn f() {",
      "  std::fs::read(path);",
      "  core_lib::db::query();",
      "  models::count();",
      "  json::to_string(&1);",
      "  u32::from(1u8);",
      "  Vec::<u8>::new();",
      "}",
    )

    expect(edges.map((edge) => [edge.source, edge.namespaceBinding])).toEqual([
      ["serde_json", "json"],
      ["self::models", "models"],
      ["std", "std"],
      ["std::fs", "std.fs"],
      ["core_lib", "core_lib"],
      ["core_lib::db", "core_lib.db"],
    ])
  })
})
