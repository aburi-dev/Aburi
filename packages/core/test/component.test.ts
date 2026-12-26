import { join } from "node:path"
import { noopRegistry } from "@aburi/test-support"
import { CORE_FRAMEWORK_DETECTION, type FrameworkDetectionVocab } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  CORE_IMPLIED_FRAMEWORKS,
  collectFrameworks,
  collectPublicApi,
  frameworkDetectionTable,
  frameworkEvidence,
} from "../src/component-manifest"
import { detectComponents, detectDependencyNames, type IgnoredPublicApiReason } from "../src/index"
import { stubFrameworkPlugin } from "./fixtures/plugins"
import { useWorkspaceTree } from "./fixtures/workspace"

const tree = useWorkspaceTree("core-component")

describe("detectComponents", () => {
  it("synthesizes one Component per pnpm workspace, id from package.json#name", async () => {
    await tree.writePnpmWorkspace("packages/*")
    for (const name of ["alpha", "beta", "gamma"]) {
      await tree.writePackage(`packages/${name}`, { name })
    }

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map((c) => `${c.roots[0]}=${c.id}`)).toEqual([
      "packages/alpha=alpha",
      "packages/beta=beta",
      "packages/gamma=gamma",
    ])
  })

  it("records the frameworks the table it is given detects", async () => {
    await tree.writePackage(".", { name: "api", dependencies: { elysia: "^1.0.0" } })
    const frameworkDetection = new Map<string, string>([
      ...CORE_FRAMEWORK_DETECTION,
      ["elysia", "elysia"],
    ])

    const detected = await detectComponents({ workspaceRoot: tree.root, frameworkDetection })
    const core = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(detected.components[0]?.frameworks).toEqual(["elysia"])
    expect(core.components[0]).not.toHaveProperty("frameworks")
  })

  it("returns the workspace root as the one Component when no manager fires", async () => {
    await tree.writePackage(".", { name: "solo" })

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map((c) => `${c.roots[0]}=${c.id}`)).toEqual([".=solo"])
  })

  it.each<[string, () => Promise<void>, string[]]>([
    [
      "the root's and each workspace package's manifest, in every dependency field",
      async () => {
        await tree.writePnpmWorkspace("packages/*")
        await tree.writePackage(".", { name: "root", devDependencies: { typescript: "^5.0.0" } })
        await tree.writePackage("packages/alpha", {
          name: "alpha",
          dependencies: { zod: "^3.0.0", react: "^18.0.0" },
        })
        await tree.writePackage("packages/beta", {
          name: "beta",
          peerDependencies: { react: "^18.0.0" },
          optionalDependencies: { "@prisma/client": "^5.0.0" },
        })
      },
      ["@prisma/client", "react", "typescript", "zod"],
    ],
    [
      "a single project's manifest",
      () => tree.writePackage(".", { name: "solo", dependencies: { "drizzle-orm": "^0.30.0" } }),
      ["drizzle-orm"],
    ],
  ])(
    "names, once each and sorted, the packages %s depends on, with the language census and without it",
    async (_, write, names) => {
      await write()

      const { dependencyNames } = await detectComponents({
        workspaceRoot: tree.root,
        frameworkDetection: CORE_FRAMEWORK_DETECTION,
      })

      expect(dependencyNames).toEqual(names)
      expect(await detectDependencyNames({ workspaceRoot: tree.root })).toEqual(names)
    },
  )

  it("names the dependencies of the manifests it can read, where detection fails on one it cannot parse", async () => {
    await tree.writePnpmWorkspace("packages/*")
    await tree.writePackage("packages/alpha", { name: "alpha", dependencies: { zod: "^3.0.0" } })
    await tree.writeSource("packages/beta/package.json", "{ nope")

    expect(await detectDependencyNames({ workspaceRoot: tree.root })).toEqual(["zod"])
    await expect(
      detectComponents({ workspaceRoot: tree.root, frameworkDetection: CORE_FRAMEWORK_DETECTION }),
    ).rejects.toMatchObject({
      code: "workspace-manifest-malformed",
    })
  })

  it("lists the Components the language census named no language for, and those of them without one", async () => {
    await tree.writePnpmWorkspace("packages/*")
    await tree.writePackage("packages/api", { name: "api" })
    await tree.writePackage("packages/docs", { name: "docs" })
    await tree.writePackage("packages/tool", { name: "tool" })
    await tree.writeLanguageFiles("packages/api/src", ".py")
    await tree.writeSource("packages/tool/main.go", "")

    const { components, languageFallbacks, withoutLanguage } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map((c) => [c.id, c.languages])).toEqual([
      ["api", ["py"]],
      ["docs", ["ts"]],
      ["tool", ["go"]],
    ])
    expect(languageFallbacks).toEqual(["docs", "tool"])
    expect(withoutLanguage).toEqual(["docs"])
  })

  it("names a root that holds no manifest after its directory, kebab-cased", async () => {
    await tree.mkdir("Store Front")

    const { components } = await detectComponents({
      workspaceRoot: join(tree.root, "Store Front"),
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map((c) => [c.id, c.name])).toEqual([["store-front", "Store Front"]])
  })

  it.each<[string, () => Promise<void>]>([
    [
      "a pnpm workspace",
      async () => {
        await tree.writePnpmWorkspace("packages/*")
        await tree.writePackage("packages/alpha", { name: "alpha" })
      },
    ],
    ["a single project", () => tree.writePackage(".", { name: "solo" })],
  ])("writes description as an explicit null for %s", async (_layout, write) => {
    await write()

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components).toHaveLength(1)
    expect(Object.hasOwn(components[0] ?? {}, "description")).toBe(true)
    expect(components[0]?.description).toBeNull()
  })

  it("produces one Component for a path nx and pnpm both declare", async () => {
    await tree.writePnpmWorkspace("apps/*")
    await tree.writeJson("nx.json", {})
    await tree.writePackage("apps/billing", { name: "billing" })
    await tree.writeJson("apps/billing/project.json", { name: "billing-e2e" })

    const { components } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(components.map((c) => `${c.roots[0]}=${c.id}`)).toEqual(["apps/billing=billing"])
  })

  it("reports a value that gave no publicApi entry under its component's final id, by id", async () => {
    await tree.writePnpmWorkspace("aaa/*", "apps/*", "libs/*")
    await tree.writePackage("aaa/zed", { name: "zed", main: "./" })
    await tree.writePackage("apps/web", { name: "web", main: "./lib/" })
    await tree.writePackage("libs/web", { name: "web", exports: { ".": "./", "./a": "./a.js" } })

    const { ignoredPublicApi } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(ignoredPublicApi).toEqual([
      {
        component: "web-apps",
        manifestPath: "apps/web/package.json",
        field: "main",
        value: "./lib/",
        reason: "directory",
      },
      {
        component: "web-libs",
        manifestPath: "libs/web/package.json",
        field: 'exports["."]',
        value: "./",
        reason: "package-directory",
      },
      {
        component: "zed",
        manifestPath: "aaa/zed/package.json",
        field: "main",
        value: "./",
        reason: "package-directory",
      },
    ])
  })

  it("names the root package.json for a single project", async () => {
    await tree.writePackage(".", { name: "solo", types: "/index.d.ts" })

    const { ignoredPublicApi } = await detectComponents({
      workspaceRoot: tree.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })

    expect(ignoredPublicApi).toEqual([
      {
        component: "solo",
        manifestPath: "package.json",
        field: "types",
        value: "/index.d.ts",
        reason: "absolute-path",
      },
    ])
  })
})

describe("frameworks from package.json dependencies", () => {
  it.each<[string, Record<string, unknown>, string[]]>([
    ["dependencies", { dependencies: { "@nestjs/core": "^10.0.0" } }, ["nestjs"]],
    [
      "every dependency block together",
      {
        dependencies: { next: "^14.0.0", react: "^18.0.0" },
        devDependencies: { "@trpc/server": "^10.0.0" },
        peerDependencies: { vue: "^3.0.0" },
        optionalDependencies: { hono: "^4.0.0" },
      },
      ["hono", "nextjs", "react", "trpc", "vue"],
    ],
    [
      "a framework declared twice, once",
      { dependencies: { next: "^15.0.0" }, devDependencies: { next: "^15.0.0" } },
      ["nextjs"],
    ],
    [
      "SvelteKit apart from the Svelte it builds on",
      { dependencies: { svelte: "^5.0.0" }, devDependencies: { "@sveltejs/kit": "^2.0.0" } },
      ["svelte", "sveltekit"],
    ],
    [
      "the build tools of React Router's framework mode and of Remix, not the router alone",
      {
        dependencies: { "react-router": "^7.0.0", "@remix-run/react": "^2.0.0" },
        devDependencies: { "@react-router/dev": "^7.0.0", "@remix-run/dev": "^2.0.0" },
      },
      ["react-router", "remix"],
    ],
    [
      "Nuxt apart from the Vue it builds on",
      { dependencies: { nuxt: "^4.0.0", vue: "^3.5.0" } },
      ["nuxt", "vue"],
    ],
    ["Nitro 2", { dependencies: { nitropack: "^2.12.0" } }, ["nitro"]],
    ["Nitro 3", { dependencies: { nitro: "^3.0.0" } }, ["nitro"]],
    ["no dependency blocks", {}, []],
  ])("reads %s", (_case, manifest, frameworks) => {
    expect(collectFrameworks({ name: "pkg", ...manifest }, CORE_FRAMEWORK_DETECTION)).toEqual(
      frameworks,
    )
  })
})

describe("the dependencies registered plugins add to detection", () => {
  const owner = stubFrameworkPlugin("framework-elysia").manifest
  const registry = (...entries: [string, string, string[]?][]) => ({
    ...noopRegistry,
    listFrameworkDetection: (): FrameworkDetectionVocab[] =>
      entries.map(([dependency, framework, implies = []]) => ({
        dependency,
        framework,
        implies,
        owner,
      })),
  })

  it("reads Aburi's own entries first, then each plugin's in registration order", () => {
    const table = frameworkDetectionTable(
      registry(["elysia", "elysia"], ["@adonisjs/core", "adonis"]),
    )
    expect([...table]).toEqual([
      ...CORE_FRAMEWORK_DETECTION,
      ["elysia", "elysia"],
      ["@adonisjs/core", "adonis"],
    ])
  })

  it("keeps Aburi's own entry for a dependency a plugin also detects", () => {
    expect(frameworkDetectionTable(registry(["express", "bun"])).get("express")).toBe("express")
  })

  it("records a plugin's framework for a package depending on it, beside Aburi's own", () => {
    const table = frameworkDetectionTable(registry(["elysia", "elysia"]))
    const manifest = { name: "api", dependencies: { elysia: "^1.0.0", react: "^19.0.0" } }
    expect(collectFrameworks(manifest, table)).toEqual(["elysia", "react"])
    expect(collectFrameworks(manifest, CORE_FRAMEWORK_DETECTION)).toEqual(["react"])
  })

  it("counts a plugin's framework as one detection records, built on what its entries imply", () => {
    const evidence = frameworkEvidence(
      registry(
        ["gatsby", "gatsby", ["react"]],
        ["gatsby-cli", "gatsby", ["react", "node"]],
        ["elysia", "elysia"],
      ),
    )
    expect([...evidence.detected]).toEqual([
      ...new Set(CORE_FRAMEWORK_DETECTION.values()),
      "gatsby",
      "elysia",
    ])
    expect(Object.fromEntries(evidence.implied)).toEqual({
      ...Object.fromEntries(CORE_IMPLIED_FRAMEWORKS),
      gatsby: ["react", "node"],
    })
  })
})

describe("the public API from package.json", () => {
  const decomposed = "café".normalize("NFD")
  const composed = decomposed.normalize("NFC")
  const collect = (manifest: Record<string, unknown>, root = ".") =>
    collectPublicApi({ name: "lib", ...manifest }, root)

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      "every target of an exports map",
      { exports: { ".": "./src/index.ts", "./client": "./src/client.ts" } },
      ["src/client.ts", "src/index.ts"],
    ],
    [
      "conditional and array exports",
      { exports: { ".": { import: "./dist/a.mjs", require: ["./dist/a.cjs"] } } },
      ["dist/a.cjs", "dist/a.mjs"],
    ],
    [
      "main, module, types and typings",
      {
        main: "./dist/index.cjs",
        module: "./dist/index.mjs",
        types: "./dist/index.d.ts",
        typings: "./dist/legacy.d.ts",
      },
      ["dist/index.cjs", "dist/index.d.ts", "dist/index.mjs", "dist/legacy.d.ts"],
    ],
    [
      "a first segment of two letters before a colon, which is no drive",
      { main: "ab:index.js" },
      ["ab:index.js"],
    ],
    ["one entry for a repeated leading `./`", { main: "././dist/index.js" }, ["dist/index.js"]],
    ["one entry for an inner `.` segment", { module: "./dist/./index.js" }, ["dist/index.js"]],
    ["one entry for a doubled slash", { types: "dist//index.js" }, ["dist/index.js"]],
    [
      "one entry for two spellings of one path, in NFC",
      { exports: { ".": `./src/${decomposed}.ts` }, main: `./src/${composed}.ts` },
      [`src/${composed}.ts`],
    ],
  ])("collects %s", (_case, manifest, entries) => {
    expect(collect(manifest)).toEqual({ entries, ignored: [] })
  })

  it("collects the files of an exports map and reports the folders it maps", () => {
    expect(collect({ exports: { ".": "./src/ok.js", "./": "./", "./lib/": "./lib/" } })).toEqual({
      entries: ["src/ok.js"],
      ignored: [
        { field: 'exports["./"]', value: "./", reason: "package-directory" },
        { field: 'exports["./lib/"]', value: "./lib/", reason: "directory" },
      ],
    })
  })

  it("reports what it ignores in the order the manifest holds it", () => {
    const manifest = {
      typings: "t/",
      types: "./",
      module: "/m.js",
      main: "lib/",
      exports: { "./b": "./b/", "./a": "./" },
    }

    expect(collect(manifest).ignored.map(({ field }) => field)).toEqual([
      "typings",
      "types",
      "module",
      "main",
      'exports["./b"]',
      'exports["./a"]',
    ])
  })

  it("writes each entry from the workspace root, through the package's directory", () => {
    const manifest = { exports: { ".": "./src/index.ts", "./*": "./src/*.ts" } }

    expect(collect(manifest, "packages/a").entries).toEqual([
      "packages/a/src/**/*.ts",
      "packages/a/src/index.ts",
    ])
  })

  it.each<[string, Record<string, unknown>, string[]]>([
    ["ends a path", { "./*": "./src/*" }, ["src/**/*"]],
    ["ends a segment's name", { "./*": "./src/lib-*.ts" }, ["src/lib-*.ts", "src/lib-*/**/*.ts"]],
    ["is a directory", { "./*": "./src/*/index.ts" }, ["src/*/**/index.ts"]],
    ["is written in a key that has none", { "./a": "./src/*.ts" }, ["src/*.ts"]],
  ])("reads the `*` of a subpath pattern across slashes where it %s", (_case, exports, entries) => {
    expect(collect({ exports }).entries).toEqual(entries)
  })

  it.each<[string, Record<string, unknown>, string[]]>([
    [
      "a subpath of a pattern",
      { "./*": "./src/*.ts", "./secret": null },
      ["!src/secret.ts", "src/**/*.ts"],
    ],
    [
      "a subpath under each condition of a pattern",
      { "./*": { types: "./t/*.d.ts", default: "./src/*.ts" }, "./a": { import: null } },
      ["!src/a.ts", "!t/a.d.ts", "src/**/*.ts", "t/**/*.d.ts"],
    ],
    [
      "a pattern inside another, the extension in the key or not",
      { "./*": "./src/*.ts", "./*.js": "./src/*.ts", "./internal/*": null },
      ["!src/internal/**/*.ts", "src/**/*.ts"],
    ],
    [
      "a pattern with a longer end",
      { "./*": "./src/*.ts", "./*.internal": null },
      ["!src/**/*.internal.ts", "src/**/*.ts"],
    ],
    [
      "nothing, where a closer pattern opens files under the one it blocks",
      {
        "./*": "./src/*.ts",
        "./internal/*": null,
        "./internal/api/*": "./src/internal/api/*.ts",
      },
      ["src/**/*.ts", "src/internal/api/**/*.ts"],
    ],
    [
      "nothing, for a subpath no pattern leads to",
      { ".": "./src/index.ts", "./secret": null },
      ["src/index.ts"],
    ],
  ])("takes out what a `null` blocks: %s", (_case, exports, entries) => {
    expect(collect({ exports })).toEqual({ entries, ignored: [] })
  })

  // From a package below the root too, so each case is decided before the root is joined.
  describe.each([".", "packages/a"])("from the package at %s", (root) => {
    it.each<[string, Record<string, unknown>, [string, string, IgnoredPublicApiReason][]]>([
      [
        "the package directory",
        { main: "./", module: ".", types: "./.", typings: "", exports: "././" },
        [
          ["main", "./", "package-directory"],
          ["module", ".", "package-directory"],
          ["types", "./.", "package-directory"],
          ["typings", "", "package-directory"],
          ["exports", "././", "package-directory"],
        ],
      ],
      [
        "a directory inside it",
        { main: "./lib/", module: "./lib/.", types: "lib/", typings: "lib/." },
        [
          ["main", "./lib/", "directory"],
          ["module", "./lib/.", "directory"],
          ["types", "lib/", "directory"],
          ["typings", "lib/.", "directory"],
        ],
      ],
      [
        "the folders an exports map maps, named by where they sit in it",
        { exports: { "./": "./", "./lib/": "./lib/", "./esm/": { import: ["./esm/"] } } },
        [
          ['exports["./"]', "./", "package-directory"],
          ['exports["./lib/"]', "./lib/", "directory"],
          ['exports["./esm/"]["import"][0]', "./esm/", "directory"],
        ],
      ],
      [
        "a path that is absolute or leaves the package",
        {
          main: "/",
          module: "/dist/index.mjs",
          types: "C:/dist/index.d.ts",
          typings: "../shared/index.d.ts",
        },
        [
          ["main", "/", "absolute-path"],
          ["module", "/dist/index.mjs", "absolute-path"],
          ["types", "C:/dist/index.d.ts", "drive-shaped-name"],
          ["typings", "../shared/index.d.ts", "parent-segment"],
        ],
      ],
      [
        "a first segment read as a drive",
        { main: "a:index.js" },
        [["main", "a:index.js", "drive-shaped-name"]],
      ],
      [
        "a `..` segment that stays inside the package",
        { exports: "./src/../index.js" },
        [["exports", "./src/../index.js", "parent-segment"]],
      ],
      [
        "a backslash",
        { exports: { ".": "dist\\index.js" } },
        [['exports["."]', "dist\\index.js", "unspellable-name"]],
      ],
      [
        "a value that fits more than one case, under the first that applies",
        {
          exports: {
            "./a": "/lib/",
            "./b": "../",
            "./c": "C:/",
            "./d": "C:\\x",
            "./e": "C:/..\\x",
          },
        },
        [
          ['exports["./a"]', "/lib/", "absolute-path"],
          ['exports["./b"]', "../", "directory"],
          ['exports["./c"]', "C:/", "directory"],
          ['exports["./d"]', "C:\\x", "unspellable-name"],
          ['exports["./e"]', "C:/..\\x", "drive-shaped-name"],
        ],
      ],
      [
        "a value that is not a string, which is not a path written wrong",
        { exports: { "./internal/*": null }, main: 42, module: true, types: {}, typings: null },
        [],
      ],
    ])("gives no entry for %s, and says which value and why", (_case, manifest, ignored) => {
      expect(collect(manifest, root)).toEqual({
        entries: [],
        ignored: ignored.map(([field, value, reason]) => ({ field, value, reason })),
      })
    })
  })
})
