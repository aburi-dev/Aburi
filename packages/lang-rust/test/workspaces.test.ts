import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import { CoreError, detectComponents, detectManagers } from "@aburi/core"
import { errorFrom, recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { CORE_FRAMEWORK_DETECTION } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { langRustPlugin, parseCargoManifest } from "../src/index"

const workspace = useScratchWorkspace("rust-workspaces")

const cargo = (name: string, ...lines: string[]) =>
  ["[package]", `name = "${name}"`, 'version = "0.1.0"', ...lines, ""].join("\n")

async function detected(
  files: Record<string, string>,
  logger = recordingLogger(),
  respectGitignore?: boolean,
) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const { workspaces } = await detectManagers(workspace.root, {
    languages: [langRustPlugin],
    logger,
    ...(respectGitignore === undefined ? {} : { respectGitignore }),
  })
  return workspaces
    .map((member) => `${member.managerTool} ${member.relativeRoot} ${member.name ?? "-"}`)
    .sort()
}

describe("a Cargo workspace", () => {
  it("lists the packages its members name, less those it excludes, and no other", async () => {
    const members = await detected({
      "Cargo.toml": '[workspace]\nmembers = ["crates/*", "tools/gen"]\nexclude = ["crates/old"]\n',
      "crates/api/Cargo.toml": cargo("api"),
      "crates/core-lib/Cargo.toml": cargo("core-lib"),
      "crates/old/Cargo.toml": cargo("old"),
      "crates/notes/README.md": "",
      "tools/gen/Cargo.toml": cargo("gen"),
      "scratch/Cargo.toml": cargo("scratch"),
    })

    expect(members).toEqual([
      "cargo crates/api api",
      "cargo crates/core-lib core-lib",
      "cargo tools/gen gen",
    ])
  })

  it("lists the root too where it declares a package", async () => {
    const members = await detected({
      "Cargo.toml": `${cargo("app")}[workspace]\nmembers = ["cli"]\n`,
      "cli/Cargo.toml": cargo("app-cli"),
    })

    expect(members).toEqual(["cargo . app", "cargo cli app-cli"])
  })

  it.each([
    [
      "TOML that does not parse",
      "[workspace\n",
      /Cargo\.toml is not TOML that parses, at line 1, column \d+: /,
    ],
    [
      "members that are not a list",
      '[workspace]\nmembers = "crates/*"\n',
      /Cargo\.toml: `workspace\.members` is not a list of strings/,
    ],
    [
      "an exclude that is not a list",
      '[workspace]\nmembers = ["crates/*"]\nexclude = 1\n',
      /Cargo\.toml: `workspace\.exclude` is not a list of strings/,
    ],
    [
      "a workspace that is not a table",
      "workspace = 1\n",
      /Cargo\.toml: `workspace` is not a table/,
    ],
    [
      "a package name that is not a string",
      "[package]\nname = 1\n",
      /Cargo\.toml: `package\.name` is not a string/,
    ],
  ])(
    "fails on a root manifest holding %s, naming the file and where",
    async (_label, text, message) => {
      await workspace.writeSource("Cargo.toml", text)

      const error = await errorFrom(CoreError, () =>
        detectManagers(workspace.root, { languages: [langRustPlugin] }),
      )

      expect(error.code).toBe("workspace-detector-failed")
      expect(error.message).toMatch(message)
    },
  )

  it("fails on the first member's manifest Cargo would refuse, naming it, as Cargo refuses the workspace", async () => {
    await workspace.writeSource("Cargo.toml", '[workspace]\nmembers = ["api", "web", "worker"]\n')
    await workspace.writeSource("api/Cargo.toml", cargo("api"))
    await workspace.writeSource("web/Cargo.toml", "[package]\nname = 1\n")
    await workspace.writeSource("worker/Cargo.toml", "[package]\nname = 2\n")

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langRustPlugin] }),
    )

    expect(error.code).toBe("workspace-detector-failed")
    expect(error.message).toMatch(/web\/Cargo\.toml: `package\.name` is not a string/)
  })

  it("fails on a root manifest that is there and cannot be read, naming it", async () => {
    await mkdir(join(workspace.root, "Cargo.toml"))

    const error = await errorFrom(CoreError, () =>
      detectManagers(workspace.root, { languages: [langRustPlugin] }),
    )

    expect(error.code).toBe("workspace-detector-failed")
    expect(error.message).toMatch(/Cargo\.toml could not be read: EISDIR/)
  })
})

describe("packages without a workspace", () => {
  it("are each a member, the root's among them, outside target, and none Cargo would refuse", async () => {
    const logger = recordingLogger()
    const members = await detected(
      {
        "Cargo.toml": cargo("app"),
        "tools/Cargo.toml": cargo("tools"),
        "target/debug/build/x/Cargo.toml": cargo("built"),
        "broken/Cargo.toml": "[package\n",
        "odd/Cargo.toml": `${cargo("odd")}[workspace]\nmembers = "a"\n`,
        "virtual/Cargo.toml": '[dependencies]\nserde = "1"\n',
      },
      logger,
    )

    expect(members).toEqual(["cargo . app", "cargo tools tools"])
    expect(logger.warnings).toEqual([
      expect.stringMatching(
        /^broken\/Cargo\.toml is not TOML that parses, at line 1, column \d+: .+, so the search for Cargo packages passes over it\.$/,
      ),
      "odd/Cargo.toml: `workspace.members` is not a list of strings, so the search for Cargo packages passes over it.",
    ])
  })

  it("are each a member where the root is none, one of a workspace below it among them", async () => {
    const members = await detected({
      "crates/core/Cargo.toml": cargo("core"),
      "rust/Cargo.toml": '[workspace]\nmembers = ["cli"]\n',
      "rust/cli/Cargo.toml": cargo("cli"),
    })

    expect(members).toEqual(["cargo crates/core core", "cargo rust/cli cli"])
  })

  it.each([
    [undefined, ["cargo . app"]],
    [true, ["cargo . app"]],
    [false, ["cargo . app", "cargo vendored vendored"]],
  ])(
    "under respectGitignore %j, include a package .gitignore leaves out only where it is false",
    async (respectGitignore, members) => {
      const found = await detected(
        {
          ".gitignore": "vendored/\n",
          "Cargo.toml": cargo("app"),
          "vendored/Cargo.toml": cargo("vendored"),
        },
        recordingLogger(),
        respectGitignore,
      )

      expect(found).toEqual(members)
    },
  )

  it("name their components by each package's name", async () => {
    await workspace.writeSource("Cargo.toml", cargo("app"))
    await workspace.writeSource("billing/Cargo.toml", cargo("billing-core"))

    const { components } = await detectComponents({
      workspaceRoot: workspace.root,
      languages: [langRustPlugin],
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map(({ id, name, roots }) => ({ id, name, roots }))).toEqual([
      { id: "app", name: "app", roots: ["."] },
      { id: "billing-core", name: "billing-core", roots: ["billing"] },
    ])
  })
})

describe("a package's frameworks", () => {
  it("are the web frameworks it depends on, by the name each is published under", async () => {
    await workspace.writeSource("Cargo.toml", '[workspace]\nmembers = ["api", "web", "worker"]\n')
    await workspace.writeSource(
      "api/Cargo.toml",
      cargo("api", "[dependencies]", 'axum = "0.7"', 'tokio = { version = "1" }'),
    )
    await workspace.writeSource(
      "web/Cargo.toml",
      cargo(
        "web",
        "[dependencies]",
        'server = { package = "actix-web", version = "4" }',
        "[dev-dependencies]",
        'warp = "0.3"',
      ),
    )
    await workspace.writeSource("worker/Cargo.toml", cargo("worker"))

    const { workspaces } = await detectManagers(workspace.root, { languages: [langRustPlugin] })

    expect(
      Object.fromEntries(workspaces.map((member) => [member.name, member.frameworks ?? []])),
    ).toEqual({
      api: ["axum"],
      web: ["actix", "warp"],
      worker: [],
    })
  })
})

describe("reading Cargo.toml", () => {
  it("reads the package, the library's path, the edition, the workspace and the dependencies", () => {
    const text = [
      "[package]",
      'name = "core-lib"',
      'edition = "2021"',
      "[lib]",
      'path = "lib/root.rs"',
      "[workspace]",
      'members = ["a"]',
      "[workspace.package]",
      'edition = "2024"',
      "[dependencies]",
      'serde = "1"',
      'db = { package = "sqlx", version = "0.7" }',
      "[dev-dependencies]",
      'serde = "1"',
      'insta = "1"',
    ].join("\n")

    expect(parseCargoManifest(text)).toEqual({
      packageName: "core-lib",
      libPath: "lib/root.rs",
      edition: "2021",
      workspace: { members: ["a"], exclude: [], edition: "2024" },
      dependencies: ["serde", "sqlx", "insta"],
    })
  })

  it("reads a virtual manifest's workspace, with the library at its default path", () => {
    expect(parseCargoManifest('[workspace]\nmembers = ["a"]\nexclude = ["b"]\n')).toEqual({
      packageName: null,
      libPath: "src/lib.rs",
      edition: null,
      workspace: { members: ["a"], exclude: ["b"], edition: null },
      dependencies: [],
    })
  })

  it.each([
    ['[package]\nname = "a"\n', null],
    ['[package]\nname = "a"\nedition = "2018"\n', "2018"],
    ['[package]\nname = "a"\nedition.workspace = true\n', "inherited"],
  ])("reads the edition %j writes as %j", (text, edition) => {
    expect(parseCargoManifest(text).edition).toBe(edition)
  })

  it.each([
    ["workspace = 1", "`workspace` is not a table"],
    ['package = "x"', "`package` is not a table"],
    ["[package]\nname = 1", "`package.name` is not a string"],
    ['[package]\nname = "a"\nedition = 2021', "`package.edition` is not a string"],
    [
      '[package]\nname = "a"\nedition = { path = "x" }',
      "`package.edition` is not a string or `{ workspace = true }`",
    ],
    ["[lib]\npath = 1", "`lib.path` is not a string"],
    ['[workspace]\nmembers = "a"', "`workspace.members` is not a list of strings"],
    ["[workspace]\nexclude = [1]", "`workspace.exclude` is not a list of strings"],
    ["[workspace]\npackage = 1", "`workspace.package` is not a table"],
    ["[workspace.package]\nedition = 2021", "`workspace.package.edition` is not a string"],
    ['dependencies = "serde"', "`dependencies` is not a table"],
    ["dev-dependencies = []", "`dev-dependencies` is not a table"],
  ])("names the file and the key Cargo would refuse in %j", (text, fault) => {
    expect(() => parseCargoManifest(text, "x/Cargo.toml")).toThrow(`x/Cargo.toml: ${fault}`)
  })
})
