import { sep } from "node:path"
import { componentLine, errorFrom, recordingLogger } from "@aburi/test-support"
import {
  CORE_FRAMEWORK_DETECTION,
  type DetectedWorkspace,
  type WorkspaceDetectionContext,
  type WorkspaceDetector,
  type WorkspaceMember,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  CoreError,
  detectComponents,
  detectManagers,
  findWorkspaceManifests,
  type WorkspaceDetectingPlugin,
} from "../src/index"
import { langManifest } from "./fixtures/plugins"
import { useWorkspaceTree } from "./fixtures/workspace"

const tree = useWorkspaceTree("core-workspace-detectors")

const CARGO: WorkspaceDetector = { tool: "cargo", markers: ["Cargo.toml"] }

/** A language plugin declaring `declared`, answering what `answer` returns, and recording each ask. */
function detectingPlugin(
  name: string,
  declared: readonly WorkspaceDetector[],
  answer: (ctx: WorkspaceDetectionContext) => unknown,
): WorkspaceDetectingPlugin & { asked: WorkspaceDetectionContext[] } {
  const base = langManifest(name, name.replace(/[^a-z]/g, ""))
  const asked: WorkspaceDetectionContext[] = []
  return {
    manifest: { ...base, provides: { ...base.provides, workspaceDetectors: [...declared] } },
    asked,
    detectWorkspaces: async (ctx) => {
      asked.push(ctx)
      return answer(ctx) as DetectedWorkspace[]
    },
  }
}

function cargoWorkspace(...members: WorkspaceMember[]): DetectedWorkspace {
  return { tool: "cargo", manifest: "Cargo.toml", patterns: ["crates/*"], members }
}

describe("a language plugin's workspace detectors", () => {
  it.each<[string, readonly string[], readonly string[] | null]>([
    ["go.mod alone", ["go.mod"], ["go"]],
    ["Cargo.toml and go.mod", ["Cargo.toml", "go.mod"], ["cargo", "go"]],
    ["neither", [], null],
  ])("asks only about the tools whose markers the root holds: %s", async (_case, files, tools) => {
    for (const file of files) await tree.writeSource(file, "")
    const plugin = detectingPlugin(
      "lang-multi",
      [CARGO, { tool: "go", markers: ["go.work", "go.mod"] }],
      () => [],
    )

    const logger = recordingLogger()

    await detectManagers(tree.root, {
      languages: [plugin],
      respectGitignore: false,
      ignore: ["vendor/**"],
      logger,
    })

    expect(plugin.asked).toEqual(
      tools === null
        ? []
        : [
            {
              workspaceRoot: tree.root,
              tools,
              respectGitignore: false,
              configIgnore: ["vendor/**"],
              log: logger,
            },
          ],
    )
  })

  it("asks about a tool that searches whatever the root holds", async () => {
    const plugin = detectingPlugin(
      "lang-multi",
      [
        { tool: "go", markers: ["go.mod"], search: true },
        { tool: "go-work", markers: ["go.work"], search: false },
      ],
      () => [],
    )

    await detectManagers(tree.root, { languages: [plugin] })

    expect(plugin.asked.map((ctx) => ctx.tools)).toEqual([["go"]])
  })

  it("makes each member a Component, named by what the plugin read or else by its directory", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => [
      cargoWorkspace(
        {
          root: "crates/core",
          manifest: "crates/core/Cargo.toml",
          name: "core-lib",
          publicApi: ["crates/core/src/lib.rs"],
          frameworks: ["axum"],
        },
        { root: "./crates/cli/", manifest: "./crates/cli/Cargo.toml" },
      ),
    ])

    const managers = await detectManagers(tree.root, { languages: [plugin] })
    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      managers,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(managers.managers).toEqual([{ tool: "cargo", roots: ["crates/cli", "crates/core"] }])
    expect(components).toEqual([
      {
        id: "cli",
        name: "cli",
        roots: ["crates/cli"],
        languages: ["ts"],
        description: null,
      },
      {
        id: "core-lib",
        name: "core-lib",
        roots: ["crates/core"],
        languages: ["ts"],
        description: null,
        publicApi: ["crates/core/src/lib.rs"],
        frameworks: ["axum"],
      },
    ])
  })

  it("merges a member with the package Aburi detects at the same directory", async () => {
    await tree.writePnpmWorkspace("apps/*")
    await tree.writePackage("apps/web", {
      name: "@acme/web",
      exports: { ".": "./src/index.ts" },
      dependencies: { react: "*" },
    })
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => [
      cargoWorkspace({
        root: "apps/web",
        manifest: "apps/web/Cargo.toml",
        name: "web-wasm",
        publicApi: ["apps/web/src/lib.rs"],
        frameworks: ["axum"],
      }),
    ])

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      languages: [plugin],
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })
    const managers = await detectManagers(tree.root, { languages: [plugin] })

    expect(components).toEqual([
      {
        id: "acme-web",
        name: "@acme/web",
        roots: ["apps/web"],
        languages: ["ts"],
        description: null,
        publicApi: ["apps/web/src/index.ts", "apps/web/src/lib.rs"],
        frameworks: ["axum", "react"],
      },
    ])
    expect(managers.managers).toEqual([
      { tool: "cargo", roots: ["apps/web"] },
      { tool: "pnpm", roots: ["apps/web"] },
    ])
  })

  it.each([
    ["Python's plugin first", false, false],
    ["Rust's plugin first", true, false],
    ["each answer reversed", false, true],
    ["Rust's plugin first, each answer reversed", true, true],
  ])(
    "names a directory from its manifests by file name, whatever the order: %s",
    async (_case, rustFirst, reversed) => {
      await tree.writeSource("Cargo.toml", "")
      await tree.writeSource("pyproject.toml", "")
      const order = <T>(items: T[]): T[] => (reversed ? items.reverse() : items)
      const python = detectingPlugin(
        "lang-python",
        [{ tool: "uv", markers: ["pyproject.toml"] }],
        () =>
          order([
            {
              tool: "uv",
              manifest: "pyproject.toml",
              members: order([
                {
                  root: "ml",
                  manifest: "ml/pyproject.toml",
                  name: "ml-py",
                  publicApi: ["ml/ml/__init__.py"],
                },
                { root: "tools", manifest: "tools/pyproject.toml", name: "tools" },
              ]),
            },
          ]),
      )
      const rust = detectingPlugin("lang-rust", [CARGO], () => [
        cargoWorkspace({ root: "ml", manifest: "ml/Cargo.toml", name: "ml-rs" }),
      ])

      const { components } = await detectComponents({
        workspaceRoot: tree.root,
        languages: rustFirst ? [rust, python] : [python, rust],
        frameworkDetection: CORE_FRAMEWORK_DETECTION,
      })

      expect(components.map(({ id, name, publicApi }) => ({ id, name, publicApi }))).toEqual([
        { id: "ml-rs", name: "ml-rs", publicApi: ["ml/ml/__init__.py"] },
        { id: "tools", name: "tools", publicApi: undefined },
      ])
    },
  )

  it("takes a Go module's id from its path's last element and its name from the whole path", async () => {
    await tree.writeSource("go.work", "")
    const go = detectingPlugin("lang-go", [{ tool: "go", markers: ["go.work"] }], () => [
      {
        tool: "go",
        manifest: "go.work",
        patterns: ["./billing", "./ledger"],
        members: [
          { root: "billing", manifest: "billing/go.mod", name: "github.com/acme/billing/v2" },
          { root: "ledger", manifest: "ledger/go.mod", name: "github.com/acme/ledger" },
        ],
      },
    ])

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      languages: [go],
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map(({ id, name }) => ({ id, name }))).toEqual([
      { id: "billing", name: "github.com/acme/billing/v2" },
      { id: "ledger", name: "github.com/acme/ledger" },
    ])
  })

  it("reports a member no Document can spell, and patterns that named no member", async () => {
    await tree.writeSource("Cargo.toml", "")
    await tree.writeSource("go.work", "")
    const plugin = detectingPlugin(
      "lang-multi",
      [CARGO, { tool: "go", markers: ["go.work"] }],
      () => [
        cargoWorkspace(
          { root: "x\\pkg", manifest: "x\\pkg/Cargo.toml" },
          { root: "crates/a", manifest: "crates/a/Cargo.toml" },
        ),
        { tool: "go", manifest: "go.work", patterns: ["./mods/*"], members: [] },
      ],
    )

    const result = await detectManagers(tree.root, { languages: [plugin] })

    expect(result.managers).toEqual([
      { tool: "cargo", roots: ["crates/a"] },
      { tool: "go", roots: [] },
    ])
    expect(result.unnameableRoots).toEqual([
      {
        tool: "cargo",
        manifestPath: "Cargo.toml",
        relativeRoot: "x\\pkg",
        reason: "unspellable-name",
        unnameablePrefix: "x\\pkg",
      },
    ])
    expect(result.unresolved).toEqual([
      { tool: "go", manifestPath: "go.work", patterns: ["./mods/*"] },
    ])
  })

  it("reports a member no Document can spell by its own manifest where no file declares it", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => [
      { tool: "cargo", members: [{ root: "x\\pkg", manifest: "x\\pkg/Cargo.toml" }] },
    ])

    const { unnameableRoots } = await detectManagers(tree.root, { languages: [plugin] })

    expect(unnameableRoots).toMatchObject([
      { tool: "cargo", manifestPath: "x\\pkg/Cargo.toml", relativeRoot: "x\\pkg" },
    ])
  })

  it("refuses a member outside the workspace", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => [
      cargoWorkspace({ root: "../shared", manifest: "../shared/Cargo.toml" }),
    ])

    const error = await errorFrom(CoreError, () =>
      detectManagers(tree.root, { languages: [plugin] }),
    )

    expect(error.code).toBe("workspace-root-outside")
  })

  it.each<[string, unknown, string]>([
    ["no list", { tool: "cargo" }, "an object, not a list of workspaces"],
    [
      "a tool it was not asked about",
      [{ tool: "go", manifest: "go.work", members: [] }],
      'workspace 0 is for tool "go", which it was not asked about (it was asked about cargo)',
    ],
    [
      "patterns no manifest declares",
      [{ tool: "cargo", patterns: ["crates/*"], members: [] }],
      "workspace 0 has patterns and no manifest declaring them",
    ],
    [
      "a manifest that is no path",
      [{ tool: "cargo", manifest: null, members: [] }],
      "workspace 0.manifest is null, not a path",
    ],
    [
      "a manifest outside the workspace",
      [{ tool: "cargo", manifest: "../Cargo.toml", members: [] }],
      'workspace 0.manifest "../Cargo.toml" leaves the workspace',
    ],
    [
      "a manifest naming the root",
      [{ tool: "cargo", manifest: "./", members: [] }],
      'workspace 0.manifest "./" names the workspace root, not a file',
    ],
    [
      "patterns that are not strings",
      [{ tool: "cargo", manifest: "Cargo.toml", patterns: [1], members: [] }],
      "workspace 0.patterns[0] is a number, not a string",
    ],
    [
      "members that are no list",
      [{ tool: "cargo", manifest: "Cargo.toml", members: {} }],
      "workspace 0.members is an object, not a list",
    ],
    [
      "a member root that is no string",
      [cargoWorkspace({ root: 42, manifest: "Cargo.toml" } as unknown as WorkspaceMember)],
      "workspace 0.members[0].root is a number, not a path",
    ],
    [
      "a name that is no string",
      [
        cargoWorkspace({
          root: "a",
          manifest: "a/Cargo.toml",
          name: 1,
        } as unknown as WorkspaceMember),
      ],
      "workspace 0.members[0].name is a number, not a string",
    ],
    [
      "an empty publicApi entry",
      [cargoWorkspace({ root: "a", manifest: "a/Cargo.toml", publicApi: [""] })],
      "workspace 0.members[0].publicApi[0] is empty",
    ],
    [
      "a publicApi entry holding a backslash",
      [cargoWorkspace({ root: "a", manifest: "a/Cargo.toml", publicApi: ["a\\src\\lib.rs"] })],
      'workspace 0.members[0].publicApi[0] "a\\src\\lib.rs" holds a backslash',
    ],
    [
      "a framework id out of form",
      [cargoWorkspace({ root: "a", manifest: "a/Cargo.toml", frameworks: ["Axum"] })],
      'workspace 0.members[0].frameworks[0] "Axum" is not a framework id',
    ],
  ])("refuses an answer with %s, naming the plugin", async (_case, answer, fault) => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => answer)

    const error = await errorFrom(CoreError, () =>
      detectManagers(tree.root, { languages: [plugin] }),
    )

    expect(error.code).toBe("workspace-detector-invalid")
    expect(error.value).toBe("lang-rust")
    expect(error.message).toContain(
      'Language plugin "lang-rust" answered detectWorkspaces with something Aburi cannot use: ',
    )
    expect(error.message).toContain(fault)
  })

  it("ends detection when a detector rejects, naming the plugin", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [CARGO], () => {
      throw new Error("cargo metadata exited with 101")
    })

    const error = await errorFrom(CoreError, () =>
      detectManagers(tree.root, { languages: [plugin] }),
    )

    expect(error.code).toBe("workspace-detector-failed")
    expect(error.value).toBe("lang-rust")
    expect(error.message).toBe(
      'Language plugin "lang-rust" failed to detect workspaces: cargo metadata exited with 101',
    )
  })

  it("refuses a plugin that declares detectors and has no detectWorkspaces to ask", async () => {
    const { detectWorkspaces: _, ...plugin } = detectingPlugin("lang-rust", [CARGO], () => [])

    const error = await errorFrom(CoreError, () =>
      detectManagers(tree.root, { languages: [plugin] }),
    )

    expect(error.code).toBe("workspace-detector-invalid")
    expect(error.value).toBe("lang-rust")
  })

  it("finds no member among the packages a search for manifests meets installed", async () => {
    await tree.writeSource("apps/web/pyproject.toml", "")
    await tree.writeSource("node_modules/tool/pyproject.toml", "")
    await tree.writeSource("apps/web/node_modules/dep/pyproject.toml", "")

    const members = await findWorkspaceManifests(tree.root, "pyproject.toml", {
      respectGitignore: false,
    })

    expect(members).toEqual([{ root: "apps/web", manifest: "apps/web/pyproject.toml" }])
  })

  it.each<[string, string[], string[]]>([
    ["a directory", ["vendor/**"], ["apps/api", "apps/web"]],
    ["a directory by its path alone", ["vendor"], ["apps/api", "apps/web"]],
    ["one project of several", ["apps/web/**"], ["apps/api", "vendor/kit"]],
    ["files of the manifest's kind", ["**/*.toml"], ["apps/api", "apps/web", "vendor/kit"]],
  ])("finds no member in what config.ignore names: %s", async (_case, configIgnore, roots) => {
    for (const root of ["apps/api", "apps/web", "vendor/kit"]) {
      await tree.writeSource(`${root}/pyproject.toml`, "")
    }

    const members = await findWorkspaceManifests(tree.root, "pyproject.toml", {
      respectGitignore: false,
      configIgnore,
    })

    expect(members.map(({ root }) => root)).toEqual(roots)
  })

  it("finds no member in a directory config.ignore names by its absolute path", async () => {
    await tree.writeSource("apps/web/pyproject.toml", "")
    await tree.writeSource("vendor/kit/pyproject.toml", "")

    const members = await findWorkspaceManifests(tree.root, "pyproject.toml", {
      respectGitignore: false,
      configIgnore: [`${tree.root.split(sep).join("/")}/vendor/**`],
    })

    expect(members.map(({ root }) => root)).toEqual(["apps/web"])
  })

  it("records no manager for a search that met no project", async () => {
    const plugin = detectingPlugin("lang-rust", [{ ...CARGO, search: true }], () => [
      { tool: "cargo", members: [] },
    ])

    const result = await detectManagers(tree.root, { languages: [plugin] })

    expect(result).toEqual({ managers: [], workspaces: [], unresolved: [], unnameableRoots: [] })
  })

  it("never asks a plugin that declares no detector", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [], () => [cargoWorkspace()])

    const result = await detectManagers(tree.root, { languages: [plugin] })

    expect(plugin.asked).toEqual([])
    expect(result.managers).toEqual([])
  })
})

describe("the workspace root beside the projects a search found", () => {
  const search = (...roots: string[]): DetectedWorkspace => ({
    tool: "cargo",
    members: roots.map((root) => ({
      root,
      manifest: root === "." ? "Cargo.toml" : `${root}/Cargo.toml`,
    })),
  })

  const answering = (...workspaces: DetectedWorkspace[]) =>
    detectingPlugin("lang-rust", [{ ...CARGO, search: true }], () => workspaces)

  const found = (...roots: string[]) => answering(search(...roots))

  async function detected(plugin: WorkspaceDetectingPlugin): Promise<string[]> {
    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      languages: [plugin],
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })
    return components.map(componentLine)
  }

  it("is a Component of the files none of them holds, whatever their depth", async () => {
    await tree.writePackage(".", { name: "@acme/shop", dependencies: { react: "*" } })
    await tree.writeLanguageFiles("src/a/b/c/d", ".ts", 2)
    await tree.writeLanguageFiles("services/api/src", ".rs")

    expect(await detected(found("services/api"))).toEqual([
      "acme-shop . ts react",
      "api services/api rs",
    ])
  })

  it("is the one Component the search made of it, where it is a project itself", async () => {
    await tree.writePackage(".", { name: "shop" })
    await tree.writeLanguageFiles("src", ".ts")
    await tree.writeLanguageFiles("services/api/src", ".rs")

    expect(await detected(found(".", "services/api"))).toEqual([
      "api services/api rs",
      "shop . rs,ts",
    ])
  })

  it.each<[string, (...workspaces: DetectedWorkspace[]) => DetectedWorkspace[]]>([
    ["the declared one first", (...workspaces) => workspaces],
    ["the search's first", (...workspaces) => workspaces.reverse()],
  ])("is none where a file declares the project the search met, answering %s", async (_, order) => {
    await tree.writeLanguageFiles("scripts", ".ts")
    await tree.writeLanguageFiles("services/api/src", ".rs")
    const member = { root: "services/api", manifest: "services/api/Cargo.toml" }

    expect(
      await detected(answering(...order(cargoWorkspace(member), search("services/api")))),
    ).toEqual(["api services/api rs"])
  })

  it("is none where it holds no source file of its own", async () => {
    await tree.writePackage(".", { name: "tooling" })
    await tree.writeSource("README.md", "")
    await tree.writeLanguageFiles("services/api/src", ".rs")
    await tree.writeLanguageFiles("services/billing/src", ".rs")

    expect(await detected(found("services/api", "services/billing"))).toEqual([
      "api services/api rs",
      "billing services/billing rs",
    ])
  })

  it("is none where a file declares the workspace's packages, which the found ones join", async () => {
    await tree.writePnpmWorkspace("web")
    await tree.writePackage("web", { name: "web" })
    await tree.writeLanguageFiles("web/src", ".ts")
    await tree.writeLanguageFiles("scripts", ".ts")
    await tree.writeLanguageFiles("services/api/src", ".rs")

    expect(await detected(found("services/api"))).toEqual(["api services/api rs", "web web ts"])
  })
})
