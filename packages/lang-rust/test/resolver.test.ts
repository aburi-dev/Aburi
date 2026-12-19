import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { createRustResolver } from "../src/index"

const workspace = useScratchWorkspace("rust-resolver")

async function resolverOver(files: Record<string, string>, respectGitignore?: boolean) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const log = recordingLogger()
  const resolver = createRustResolver({
    workspaceRoot: workspace.root,
    log,
    ...(respectGitignore === undefined ? {} : { respectGitignore }),
  })
  return { resolver, log }
}

const CARGO = {
  "Cargo.toml": '[workspace]\nmembers = ["crates/*"]\n[workspace.package]\nedition = "2021"\n',
  "crates/app/Cargo.toml": '[package]\nname = "app"\nedition.workspace = true\n',
  "crates/core-lib/Cargo.toml":
    '[package]\nname = "core-lib"\nedition = "2021"\n[lib]\npath = "lib/root.rs"\n',
  "crates/app/vendor/Cargo.toml": '[package]\nname = "vendored"\nedition = "2021"\n',
  "crates/legacy/Cargo.toml": '[package]\nname = "legacy"\n',
  "crates/app/src/bin/tool/main.rs": "",
  "crates/app/tests/it/main.rs": "",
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
    ["crate::cli", "crates/core-lib/src/main.rs", ["crates/core-lib/src/cli"]],
    ["crate::cli", "crates/core-lib/src/cli/args.rs", ["crates/core-lib/src/cli"]],
    ["crate::cli", "crates/app/src/bin/single.rs", ["crates/app/src/bin/cli"]],
    ["crate", "crates/app/src/bin/single.rs", ["crates/app/src/bin/single"]],
    ["crate::cli", "crates/app/src/bin/tool/main.rs", ["crates/app/src/bin/tool/cli"]],
    ["crate::cli", "crates/app/src/bin/tool/args.rs", ["crates/app/src/bin/tool/cli"]],
    ["super", "crates/app/src/bin/tool/args.rs", ["crates/app/src/bin/tool/main"]],
    ["crate::common", "crates/app/tests/smoke.rs", ["crates/app/tests/common"]],
    ["self::common", "crates/app/tests/smoke.rs", ["crates/app/tests/common"]],
    ["crate::common", "crates/app/tests/it/main.rs", ["crates/app/tests/it/common"]],
    ["crate::x", "crates/app/tests/common/mod.rs", ["crates/app/tests/x"]],
    ["crate", "crates/app/tests/common/mod.rs", []],
    ["crate", "crates/app/build.rs", ["crates/app/build"]],
    ["self::x", "crates/app/build.rs", ["crates/app/x"]],
    ["super::helper", "crates/app/src/commands/build.rs", ["crates/app/src/commands/helper"]],
    ["self::x", "crates/app/src/commands/build.rs", ["crates/app/src/commands/build/x"]],
    ["self::x", "crates/app/src/a/main.rs", ["crates/app/src/a/main/x"]],
    ["super::helper", "crates/app/src/tests/helpers.rs", ["crates/app/src/tests/helper"]],
    ["self::x", "crates/app/src/net/bin/tool.rs", ["crates/app/src/net/bin/tool/x"]],
    ["crate::x", "crates/app/vendor/src/lib.rs", ["crates/app/vendor/src/x"]],
    ["models::User", "crates/app/src/a.rs", ["crates/app/src/a/models/User"]],
    ["models::User", "crates/app/src/lib.rs", ["crates/app/src/models/User"]],
    ["::core_lib::db", "crates/app/src/a.rs", ["crates/core-lib/lib/db"]],
    [
      "models::User",
      "crates/legacy/src/a.rs",
      ["crates/legacy/src/a/models/User", "crates/legacy/src/models/User"],
    ],
    ["::models::User", "crates/legacy/src/a.rs", ["crates/legacy/src/models/User"]],
  ])("reads %s from %s as %j", async (path, from, files) => {
    const { resolver, log } = await resolverOver(CARGO)

    expect(await resolver.resolve(path, from)).toEqual(files)
    expect(log.warnings).toEqual([])
  })

  it("lets a package nested one directory down answer for its files over the root's", async () => {
    const { resolver } = await resolverOver({
      "Cargo.toml": '[package]\nname = "root"\nedition = "2021"\n',
      "a/Cargo.toml": '[package]\nname = "a"\nedition = "2021"\n',
    })

    expect(await resolver.resolve("crate::m", "a/src/lib.rs")).toEqual(["a/src/m"])
    expect(await resolver.resolve("crate::m", "src/lib.rs")).toEqual(["src/m"])
  })

  it.each([
    "std::fmt",
    "core::mem",
    "alloc::vec",
    "proc_macro",
    "test",
    "crate::r#mod::not-a-name",
    "::serde::de",
  ])("is nowhere for %s", async (path) => {
    const { resolver } = await resolverOver(CARGO)

    expect(await resolver.resolve(path, "crates/app/src/lib.rs")).toEqual([])
  })

  it("reads a tree without manifests as one crate rooted at src, under Rust 2018", async () => {
    const { resolver } = await resolverOver({ "src/lib.rs": "" })

    expect(await resolver.resolve("crate::a", "src/b.rs")).toEqual(["src/a"])
    expect(await resolver.resolve("self::a", "src/lib.rs")).toEqual(["src/a"])
    expect(await resolver.resolve("a::f", "src/b.rs")).toEqual(["src/b/a/f"])
  })

  it.each([
    ["passes over", undefined, ["src/ignored/x"]],
    ["passes over", true, ["src/ignored/x"]],
    ["reads", false, ["ignored/src/x"]],
  ])(
    "%s a package a .gitignore leaves out where respectGitignore is %s",
    async (_verb, respectGitignore, files) => {
      const { resolver, log } = await resolverOver(
        {
          ".gitignore": "ignored/\n",
          "Cargo.toml": '[package]\nname = "root"\n',
          "ignored/Cargo.toml": '[package]\nname = "ignored"\n',
        },
        respectGitignore,
      )

      expect(await resolver.resolve("ignored::x", "src/lib.rs")).toEqual(files)
      expect(log.warnings).toEqual([])
    },
  )

  it("passes over a manifest Cargo would refuse, saying so", async () => {
    const { resolver, log } = await resolverOver({
      "Cargo.toml": '[package]\nname = "root"\n',
      "broken/Cargo.toml": "[package\n",
      "odd/Cargo.toml": '[package]\nname = "odd"\n[workspace]\nmembers = "a"\n',
    })

    expect(await resolver.resolve("root::x", "src/lib.rs")).toEqual(["src/x"])
    expect(await resolver.resolve("odd::x", "src/lib.rs")).toEqual(["src/odd/x"])
    expect(log.warnings).toEqual([
      expect.stringMatching(
        /^broken\/Cargo\.toml is not TOML that parses, at line 1, column \d+: .+, so the search for Cargo packages passes over it\.$/,
      ),
      "odd/Cargo.toml: `workspace.members` is not a list of strings, so the search for Cargo packages passes over it.",
    ])
  })
})
