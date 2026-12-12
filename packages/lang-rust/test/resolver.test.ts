import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { createRustResolver } from "../src/index"

const workspace = useScratchWorkspace("rust-resolver")

async function resolverOver(files: Record<string, string>) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const log = recordingLogger()
  return { resolver: createRustResolver({ workspaceRoot: workspace.root, log }), log }
}

const CARGO = {
  "Cargo.toml": '[workspace]\nmembers = ["crates/*"]\n',
  "crates/app/Cargo.toml": '[package]\nname = "app"\n',
  "crates/core-lib/Cargo.toml": '[package]\nname = "core-lib"\n[lib]\npath = "lib/root.rs"\n',
  "crates/app/vendor/Cargo.toml": '[package]\nname = "vendored"\n',
}

describe("where a path is looked for", () => {
  it.each([
    ["crate::models::User", "crates/app/src/a/b.rs", ["crates/app/src/models/User"]],
    ["crate", "crates/app/src/a.rs", ["crates/app/src/lib", "crates/app/src/main"]],
    ["self::util", "crates/app/src/lib.rs", ["crates/app/src/util"]],
    ["self::util", "crates/app/src/a/mod.rs", ["crates/app/src/a/util"]],
    ["self::util", "crates/app/src/a/b.rs", ["crates/app/src/a/b/util"]],
    ["self", "crates/app/src/a/b.rs", ["crates/app/src/a/b"]],
    ["super::x", "crates/app/src/a/b.rs", ["crates/app/src/a/x"]],
    ["super::super::x", "crates/app/src/a/b/c.rs", ["crates/app/src/a/x"]],
    ["super", "crates/app/src/a/b.rs", ["crates/app/src/a"]],
    ["super", "crates/app/src/a.rs", ["crates/app/src/lib", "crates/app/src/main"]],
    ["core_lib::db", "crates/app/src/lib.rs", ["crates/core-lib/lib/db"]],
    ["core_lib", "crates/app/src/lib.rs", ["crates/core-lib/lib/root"]],
    ["crate::db", "crates/core-lib/lib/a.rs", ["crates/core-lib/lib/db"]],
    ["crate::cli", "crates/app/src/bin/tool.rs", ["crates/app/src/bin/cli"]],
    ["crate::common", "crates/app/tests/it.rs", ["crates/app/tests/common"]],
    ["self::common", "crates/app/tests/it.rs", ["crates/app/tests/common"]],
    ["crate::x", "crates/app/vendor/src/lib.rs", ["crates/app/vendor/src/x"]],
    [
      "models::User",
      "crates/app/src/a.rs",
      ["crates/app/src/a/models/User", "crates/app/src/models/User"],
    ],
  ])("reads %s from %s as %j", async (path, from, files) => {
    const { resolver, log } = await resolverOver(CARGO)

    expect(await resolver.resolve(path, from)).toEqual(files)
    expect(log.warnings).toEqual([])
  })

  it.each([
    "std::fmt",
    "core::mem",
    "alloc::vec",
    "proc_macro",
    "test",
    "crate::r#mod::not-a-name",
  ])("is nowhere for %s", async (path) => {
    const { resolver } = await resolverOver(CARGO)

    expect(await resolver.resolve(path, "crates/app/src/lib.rs")).toEqual([])
  })

  it("reads a tree without manifests as one crate rooted at src", async () => {
    const { resolver } = await resolverOver({ "src/lib.rs": "" })

    expect(await resolver.resolve("crate::a", "src/b.rs")).toEqual(["src/a"])
  })

  it("passes over a manifest that does not parse, and a package a .gitignore leaves out", async () => {
    const { resolver, log } = await resolverOver({
      ".gitignore": "ignored/\n",
      "Cargo.toml": '[package]\nname = "root"\n',
      "broken/Cargo.toml": "[package\n",
      "ignored/Cargo.toml": '[package]\nname = "ignored"\n',
    })

    expect(await resolver.resolve("ignored::x", "src/lib.rs")).toEqual(["src/ignored/x"])
    expect(await resolver.resolve("root::x", "src/lib.rs")).toEqual(["src/x"])
    expect(log.warnings).toEqual([])
  })
})
