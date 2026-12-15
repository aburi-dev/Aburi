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

async function detected(files: Record<string, string>, logger = recordingLogger()) {
  for (const [file, text] of Object.entries(files)) await workspace.writeSource(file, text)
  const { workspaces } = await detectManagers(workspace.root, {
    languages: [langRustPlugin],
    logger,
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
  it("reads the package, the library's path, the workspace and the dependencies", () => {
    const text = [
      "[package]",
      'name = "core-lib"',
      "[lib]",
      'path = "lib/root.rs"',
      "[workspace]",
      'members = ["a"]',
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
      workspace: { members: ["a"], exclude: [] },
      dependencies: ["serde", "sqlx", "insta"],
    })
  })

  it("reads a virtual manifest's workspace, with the library at its default path", () => {
    expect(parseCargoManifest('[workspace]\nmembers = ["a"]\nexclude = ["b"]\n')).toEqual({
      packageName: null,
      libPath: "src/lib.rs",
      workspace: { members: ["a"], exclude: ["b"] },
      dependencies: [],
    })
  })

  it("names the file and the key a list of members that is not one fails on", () => {
    expect(() => parseCargoManifest('[workspace]\nmembers = "a"\n', "x/Cargo.toml")).toThrow(
      "x/Cargo.toml: `workspace.members` is not a list of strings",
    )
  })
})
