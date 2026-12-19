import { errorFrom, recordingLogger } from "@aburi/test-support"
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

    await detectManagers(tree.root, { languages: [plugin], respectGitignore: false, logger })

    expect(plugin.asked).toEqual(
      tools === null
        ? []
        : [{ workspaceRoot: tree.root, tools, respectGitignore: false, log: logger }],
    )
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
      "no manifest",
      [{ tool: "cargo", members: [] }],
      "workspace 0.manifest is undefined, not a path",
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

  it("never asks a plugin that declares no detector", async () => {
    await tree.writeSource("Cargo.toml", "")
    const plugin = detectingPlugin("lang-rust", [], () => [cargoWorkspace()])

    const result = await detectManagers(tree.root, { languages: [plugin] })

    expect(plugin.asked).toEqual([])
    expect(result.managers).toEqual([])
  })
})
