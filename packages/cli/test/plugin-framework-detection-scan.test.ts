import { readFile } from "node:fs/promises"
import { useScratchWorkspace } from "@aburi/test-support"
import type { FrameworkManifest, IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { EXIT, IR_JSON_FILENAME } from "../src"
import { FRAMEWORK_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { runCliIn } from "./run-cli"
import { defaultOutput, TYPESCRIPT, writeConfig, writeFileAt, writePackageJson } from "./workspace"

const workspace = useScratchWorkspace("plugin-framework-detection")

/** A plugin for `elysia` that classifies every function, detecting `elysia` when `detects`. */
function elysiaPlugin(detects: boolean): string {
  const manifest: FrameworkManifest = {
    ...FRAMEWORK_MANIFEST,
    name: "framework-elysia",
    provides: {
      ...FRAMEWORK_MANIFEST.provides,
      frameworks: ["elysia"],
      extKinds: [{ id: "framework:elysia:handler", baseKind: "function", description: "handler" }],
      derivedByPrefixes: ["framework:elysia"],
      ...(detects ? { frameworkDetection: [{ dependency: "elysia", framework: "elysia" }] } : {}),
    },
  }
  return pluginModuleSource(
    manifest,
    `  init: async () => {},
  classifySymbol: (symbol) =>
    symbol.kind === "function"
      ? { extKind: "framework:elysia:handler", derivedBy: "framework:elysia:handler" }
      : null,`,
  )
}

/** A pnpm workspace of `apps/api`, depending on elysia, and `apps/web`, on react. */
async function writeWorkspace(detects: boolean): Promise<void> {
  await writeFileAt(workspace.root, "pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n")
  await writePackageJson(workspace.root, { name: "root", private: true })
  await writeConfig(workspace.root, { ...TYPESCRIPT, frameworks: ["./framework-elysia.mjs"] })
  await writeFileAt(workspace.root, "framework-elysia.mjs", elysiaPlugin(detects))
  for (const [name, dependency] of [
    ["api", "elysia"],
    ["web", "react"],
  ] as const) {
    await writePackageJson(`${workspace.root}/apps/${name}`, {
      name,
      dependencies: { [dependency]: "*" },
    })
    await writeFileAt(
      workspace.root,
      `apps/${name}/src/handler.ts`,
      "export function handle() {}\n",
    )
  }
}

async function scanned(): Promise<IR> {
  const { code, stdout, stderr } = await runCliIn(workspace.root, ["scan", "--no-timestamp"])
  expect(code, `${stderr}${stdout}`).toBe(EXIT.SUCCESS)
  return JSON.parse(await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8")) as IR
}

describe("aburi scan with a framework plugin that detects its framework through a dependency", () => {
  it.each<[string, boolean, Record<string, string[] | undefined>, Record<string, string | null>]>([
    [
      "records it for the package depending on it and leaves the plugin out of the other",
      true,
      { api: ["elysia"], web: ["react"] },
      { "apps/api": "framework:elysia:handler", "apps/web": null },
    ],
    [
      "without the declaration, records nothing for it and runs the plugin everywhere",
      false,
      { api: undefined, web: ["react"] },
      { "apps/api": "framework:elysia:handler", "apps/web": "framework:elysia:handler" },
    ],
  ])("%s", async (_case, detects, frameworks, extKinds) => {
    await writeWorkspace(detects)

    const ir = await scanned()

    expect(Object.fromEntries(ir.components.map((c) => [c.id, c.frameworks]))).toEqual(frameworks)
    const handlers = ir.symbols.filter((symbol) => symbol.name === "handle")
    expect(
      Object.fromEntries(
        handlers.map((symbol) => [symbol.source.file.split("/src/")[0], symbol.extKind]),
      ),
    ).toEqual(extKinds)
  })
})

/** A plugin for `remix`, detected through `@remix-run/react` as built on what `implies` names. */
function remixPlugin(implies: string[]): string {
  const manifest: FrameworkManifest = {
    ...FRAMEWORK_MANIFEST,
    name: "framework-remix",
    provides: {
      ...FRAMEWORK_MANIFEST.provides,
      frameworks: ["remix"],
      frameworkDetection: [{ dependency: "@remix-run/react", framework: "remix", implies }],
    },
  }
  return pluginModuleSource(manifest, "  init: async () => {},\n  classifySymbol: () => null,")
}

describe("aburi scan with a plugin whose detected framework is built on another", () => {
  it.each<[string, string[], string | null]>([
    ["leaves the React plugin out of a package recording it alone", [], null],
    [
      "keeps the React plugin on where the entry implies react",
      ["react"],
      "framework:react:component",
    ],
  ])("%s", async (_case, implies, extKind) => {
    await writeFileAt(workspace.root, "pnpm-workspace.yaml", "packages:\n  - 'apps/*'\n")
    await writePackageJson(workspace.root, { name: "root", dependencies: { react: "*" } })
    await writeConfig(workspace.root, {
      ...TYPESCRIPT,
      frameworks: ["framework-react", "./framework-remix.mjs"],
    })
    await writeFileAt(workspace.root, "framework-remix.mjs", remixPlugin(implies))
    await writePackageJson(`${workspace.root}/apps/web`, {
      name: "web",
      dependencies: { "@remix-run/react": "*" },
    })
    await writeFileAt(
      workspace.root,
      "apps/web/app/Page.tsx",
      "export function Page() {\n  return <main />\n}\n",
    )

    const ir = await scanned()

    expect(ir.components.map((c) => [c.id, c.frameworks])).toEqual([["web", ["remix"]]])
    expect(ir.symbols.find((symbol) => symbol.name === "Page")?.extKind ?? null).toBe(extKind)
  })
})
