import {
  importEdge,
  makeCall,
  namespaceReexportEdge,
  reexportEdge,
  starReexportEdge,
  useScratchWorkspace,
} from "@aburi/test-support"
import type {
  CallCandidate,
  EffectPlugin,
  ImportEdge,
  ImportedResult,
  ImportedValue,
  LanguagePlugin,
  PackageReference,
  ThisBinding,
  TypeDeclaration,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { scanStubs, stubEffectsPlugin, stubFrameworkPlugin } from "../fixtures/plugins"
import {
  type Aliases,
  CONSUMER,
  moduleLanguage,
  named,
  newRecorder,
  type StubModule,
  type StubModules,
  writeModules,
} from "../fixtures/stub-modules"

const workspace = useScratchWorkspace("effect-imports")

const ALIASES: Aliases = { "@app/db": ["libs/db/index.stub"] }
const WORKSPACE_PACKAGES = [
  { name: "@acme/db", root: "packages/db", entry: { main: "./index.stub" } },
]

interface Seen {
  /** The edges each file's calls were classified against, by file. */
  readonly imports: Map<string, readonly ImportEdge[]>
  /** The targets the effect plugin was asked about, by file. */
  readonly asked: Map<string, string[]>
  /** The edges each file's framework classification was handed, by file. */
  readonly frameworkImports: Map<string, readonly ImportEdge[]>
  /** The package class each call the effect plugin was asked about was handed, by file. */
  readonly inherited: Map<string, (PackageReference | null)[]>
  /** What the variable each call's receiver type names holds, as it was handed, by file. */
  readonly receiverTypeValues: Map<string, (ImportedValue | null)[]>
  /** What each call's receiver type and root type are declared as, as they were handed, by file. */
  readonly typeDeclarations: Map<string, (TypeDeclaration | null)[][]>
  /** Whether each call was marked as one of what the workspace declares, by file. */
  readonly workspaceMembers: Map<string, (boolean | undefined)[]>
  /** The classes said to have the method each call names, by file. */
  readonly methodOf: Map<string, (readonly string[] | undefined)[]>
  /** The names each file declares, as the effect plugin was handed them, by file. */
  readonly declared: Map<string, readonly string[]>
}

type Manifests = Readonly<Record<string, object>>

async function scanModules(
  modules: StubModules,
  language: LanguagePlugin = moduleLanguage({ aliases: ALIASES }),
  readsImportedValues = true,
  manifests: Manifests = {},
): Promise<Seen> {
  await writeModules(workspace, modules)
  for (const [path, manifest] of Object.entries(manifests)) {
    await workspace.writeSource(path, JSON.stringify(manifest))
  }
  const seen: Seen = {
    imports: new Map(),
    asked: new Map(),
    frameworkImports: new Map(),
    inherited: new Map(),
    receiverTypeValues: new Map(),
    typeDeclarations: new Map(),
    workspaceMembers: new Map(),
    methodOf: new Map(),
    declared: new Map(),
  }
  const effects = {
    ...stubEffectsPlugin("effects-stub", (call, ctx) => {
      seen.imports.set(ctx.file.path, ctx.file.imports)
      seen.declared.set(ctx.file.path, [...(ctx.file.declared ?? [])].sort())
      const asked = seen.asked.get(ctx.file.path) ?? []
      asked.push(call.target)
      seen.asked.set(ctx.file.path, asked)
      const inherited = seen.inherited.get(ctx.file.path) ?? []
      inherited.push(call.inheritedFrom ?? null)
      seen.inherited.set(ctx.file.path, inherited)
      const values = seen.receiverTypeValues.get(ctx.file.path) ?? []
      values.push(call.receiverTypeValue ?? null)
      seen.receiverTypeValues.set(ctx.file.path, values)
      const declarations = seen.typeDeclarations.get(ctx.file.path) ?? []
      declarations.push([
        call.receiverTypeDeclaration ?? null,
        call.receiverRootTypeDeclaration ?? null,
      ])
      seen.typeDeclarations.set(ctx.file.path, declarations)
      const members = seen.workspaceMembers.get(ctx.file.path) ?? []
      members.push(call.workspaceMember)
      seen.workspaceMembers.set(ctx.file.path, members)
      const classes = seen.methodOf.get(ctx.file.path) ?? []
      classes.push(call.methodOf)
      seen.methodOf.set(ctx.file.path, classes)
      return null
    }),
    readsImportedValues,
  }
  const framework = stubFrameworkPlugin("framework-stub", {
    classifySymbol: (_symbol, ctx) => {
      seen.frameworkImports.set(ctx.file.path, ctx.imports)
      return null
    },
  })
  await scanStubs(workspace.root, {
    languages: [language],
    frameworks: [framework],
    effects: [effects],
    workspacePackages: WORKSPACE_PACKAGES,
  })
  return seen
}

const ANY_CALL = makeCall({ target: "client.user.findMany" })

/** `import local = require(source)`, which binds the module whole. */
function wholeModule(source: string, local: string): ImportEdge {
  return importEdge({ source, symbols: "*", namespaceBinding: local })
}

function consumerOf(...imports: ImportEdge[]): StubModule {
  return { imports, calls: [ANY_CALL] }
}

function upstreamOf(edges: readonly ImportEdge[] | undefined): [string, object | null][] {
  return (edges ?? []).map((edge) => [
    edge.source,
    edge.upstream === undefined ? null : Object.fromEntries(edge.upstream),
  ])
}

describe("scan — what the modules a file imports from import, as an effect plugin reads them", () => {
  it.each<[string, StubModules, [string, object | null][]]>([
    [
      "a relative module that declares the name",
      {
        [CONSUMER]: consumerOf(named("./db.stub", "client")),
        "src/db.stub": { imports: [named("@vendor/orm", "Client"), named("./env.stub", "env")] },
      },
      [["./db.stub", { client: ["./env.stub", "@vendor/orm"] }]],
    ],
    [
      "a name renamed on import, keyed as the module exports it",
      {
        [CONSUMER]: consumerOf(named("./db.stub", "client as db")),
        "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["./db.stub", { client: ["@vendor/orm"] }]],
    ],
    [
      "a barrel's re-export, through to the module that declares the name",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": { imports: [reexportEdge("./db.stub", "client")] },
        "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["./index.stub", { client: ["@vendor/orm"] }]],
    ],
    [
      "a barrel's `export *`, through to the target that exports the name",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": {
          imports: [starReexportEdge("./cache.stub"), starReexportEdge("./db.stub")],
        },
        "src/cache.stub": { imports: [named("@vendor/kv", "Store")], exports: ["cache"] },
        "src/db.stub": { imports: [named("@vendor/orm", "Client")], exports: ["client"] },
      },
      [["./index.stub", { client: ["@vendor/orm"] }]],
    ],
    [
      "a barrel's own imports, where no `export *` target shows the name",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": {
          imports: [starReexportEdge("./db.stub"), named("@vendor/log", "log")],
        },
        "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["./index.stub", { client: ["./db.stub", "@vendor/log"] }]],
    ],
    [
      "a barrel's own imports, where its `export *` targets lead back to it",
      {
        [CONSUMER]: consumerOf(named("./a.stub", "client")),
        "src/a.stub": { imports: [starReexportEdge("./b.stub"), named("@vendor/log", "log")] },
        "src/b.stub": { imports: [starReexportEdge("./a.stub")] },
      },
      [["./a.stub", { client: ["./b.stub", "@vendor/log"] }]],
    ],
    [
      "an `export *` target whose own `export *` passes on what a package exports",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "Client")),
        "src/index.stub": { imports: [starReexportEdge("./orm.stub")] },
        "src/orm.stub": { imports: [starReexportEdge("@vendor/orm")] },
      },
      [["./index.stub", { Client: ["@vendor/orm"] }]],
    ],
    [
      "a namespace import of an `export *` barrel, under `*` with the barrel's own imports",
      {
        [CONSUMER]: consumerOf(
          importEdge({ source: "./index.stub", symbols: "*", namespaceBinding: "lib" }),
        ),
        "src/index.stub": { imports: [starReexportEdge("./db.stub")] },
        "src/db.stub": { imports: [named("@vendor/orm", "Client")], exports: ["client"] },
      },
      [["./index.stub", { "*": ["./db.stub"] }]],
    ],
    [
      "a re-export that ends at a package, which becomes the name's origin",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "Client")),
        "src/index.stub": { imports: [reexportEdge("@vendor/orm", "Client")] },
      },
      [["./index.stub", { Client: ["@vendor/orm"] }]],
    ],
    [
      "a namespace import, under `*`",
      {
        [CONSUMER]: consumerOf(
          importEdge({ source: "./db.stub", symbols: "*", namespaceBinding: "db" }),
        ),
        "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["./db.stub", { "*": ["@vendor/orm"] }]],
    ],
    [
      "a default import, under `default`",
      {
        [CONSUMER]: consumerOf(named("./db.stub", "default as db")),
        "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["./db.stub", { default: ["@vendor/orm"] }]],
    ],
    [
      "a path alias the language maps into the workspace",
      {
        [CONSUMER]: consumerOf(named("@app/db", "client")),
        "libs/db/index.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["@app/db", { client: ["@vendor/orm"] }]],
    ],
    [
      "a workspace package's name",
      {
        [CONSUMER]: consumerOf(named("@acme/db", "client")),
        "packages/db/index.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      [["@acme/db", { client: ["@vendor/orm"] }]],
    ],
    [
      "nothing for a package outside the workspace, or a module the workspace does not hold",
      { [CONSUMER]: consumerOf(named("@vendor/orm", "Client"), named("./missing.stub", "client")) },
      [
        ["@vendor/orm", null],
        ["./missing.stub", null],
      ],
    ],
    [
      "nothing for two barrels re-exporting the name from each other",
      {
        [CONSUMER]: consumerOf(named("./a.stub", "client")),
        "src/a.stub": { imports: [reexportEdge("./b.stub", "client")] },
        "src/b.stub": { imports: [reexportEdge("./a.stub", "client")] },
      },
      [["./a.stub", null]],
    ],
  ])("follows %s", async (_case, modules, expected) => {
    const seen = await scanModules(modules)
    expect(upstreamOf(seen.imports.get(CONSUMER))).toEqual(expected)
  })

  describe("which names a package outside the workspace is known to export", () => {
    const externalNames = async (edge: ImportEdge, manifests: Manifests) => {
      const modules: StubModules = {
        [CONSUMER]: consumerOf(edge),
        "libs/db/index.stub": { imports: [] },
        "packages/db/index.stub": { imports: [] },
        "src/index.stub": { imports: [reexportEdge("@vendor/orm", "Client")] },
        "src/aliased.stub": { imports: [reexportEdge("$lib/db", "Client")] },
      }
      const aliases = { ...ALIASES, "@app/gone": ["libs/gone/index.stub"] }
      const seen = await scanModules(modules, moduleLanguage({ aliases }), true, manifests)
      return seen.imports.get(CONSUMER)?.map(({ external }) => external && [...external])
    }
    const depending = (name: string, range = "^1.0.0") => ({ dependencies: { [name]: range } })

    it.each<[string, ImportEdge, Manifests, string[]]>([
      [
        "a package the workspace root depends on",
        named("@vendor/orm/node", "Client", "sql as query"),
        { "package.json": { devDependencies: { "@vendor/orm": "^1.0.0" } } },
        ["Client", "sql"],
      ],
      [
        "a package bound whole",
        wholeModule("@vendor/orm", "orm"),
        { "package.json": depending("@vendor/orm") },
        ["*"],
      ],
      [
        "a package only a manifest above the nearest one names",
        named("@vendor/orm", "Client"),
        { "package.json": depending("@vendor/orm"), "src/package.json": { name: "app" } },
        ["Client"],
      ],
      [
        "a package only its types are installed for",
        named("@vendor/orm", "Client"),
        { "package.json": { devDependencies: { "@types/vendor__orm": "^1.0.0" } } },
        ["Client"],
      ],
      ["a module of the runtime's", named("node:fs/promises", "FileHandle"), {}, ["FileHandle"]],
      [
        "a package's name a workspace module passes on",
        named("./index.stub", "Client"),
        { "package.json": depending("@vendor/orm") },
        ["Client"],
      ],
    ])("holds those of %s", async (_case, edge, manifests, expected) => {
      expect(await externalNames(edge, manifests)).toEqual([expected])
    })

    it.each<[string, ImportEdge, Manifests]>([
      ["a package no manifest names", named("@vendor/orm", "Client"), {}],
      [
        "a package only a manifest beside the module's own names",
        named("@vendor/orm", "Client"),
        { "libs/package.json": depending("@vendor/orm") },
      ],
      [
        "a package of the workspace's the scan was not told of",
        named("@acme/kit", "Client"),
        { "package.json": depending("@acme/kit", "workspace:*") },
      ],
      [
        "a workspace package",
        named("@acme/db", "client"),
        { "package.json": depending("@acme/db") },
      ],
      [
        "a workspace package's name no file answers",
        named("@acme/db/missing", "client"),
        { "package.json": depending("@acme/db") },
      ],
      ["a path alias", named("@app/db", "client"), {}],
      [
        "a path alias mapped to a file the workspace does not hold",
        named("@app/gone", "client"),
        {},
      ],
      ["a path alias nothing maps", named("$lib/server/db", "client"), {}],
      [
        "a path alias nothing maps, passed on by a workspace module",
        named("./aliased.stub", "Client"),
        {},
      ],
      ["a relative module the workspace does not hold", named("./missing.stub", "client"), {}],
    ])("holds none for %s", async (_case, edge, manifests) => {
      expect(await externalNames(edge, manifests)).toEqual([undefined])
    })
  })

  const BROKEN = "src/broken.stub"

  it.each<[string, StubModules]>([
    [
      "comes from a module that cannot be parsed",
      { [CONSUMER]: consumerOf(named("./broken.stub", "client")), [BROKEN]: {} },
    ],
    [
      "may come from a barrel's `export *` target that cannot be parsed",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": {
          imports: [starReexportEdge("./broken.stub"), starReexportEdge("./cache.stub")],
        },
        [BROKEN]: {},
        "src/cache.stub": { imports: [named("@vendor/kv", "Store")], exports: ["cache"] },
      },
    ],
  ])("follows nothing for a name that %s", async (_case, modules) => {
    const seen = await scanModules(
      modules,
      moduleLanguage({ aliases: ALIASES, unparsable: BROKEN }),
    )
    expect(upstreamOf(seen.imports.get(CONSUMER)).map(([, upstream]) => upstream)).toEqual([null])
  })

  it.each<[string, StubModules, [string, string][], [string, string][] | undefined]>([
    [
      "under its own name",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "Client")),
        "src/index.stub": { imports: [reexportEdge("@vendor/orm", "Client")] },
      },
      [["Client", "@vendor/orm"]],
      undefined,
    ],
    [
      "under the name a re-export renames, as the package exports it",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "fetch as get")),
        "src/index.stub": { imports: [reexportEdge("@vendor/fetch", "default as fetch")] },
      },
      [["fetch", "@vendor/fetch"]],
      [["fetch", "default"]],
    ],
    [
      "under the name a re-export further up the chain renames",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": { imports: [reexportEdge("./db.stub", "client")] },
        "src/db.stub": { imports: [reexportEdge("@vendor/orm", "Client as client")] },
      },
      [["client", "@vendor/orm"]],
      [["client", "Client"]],
    ],
    [
      "as `*` for a package re-exported whole",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "http")),
        "src/index.stub": { imports: [namespaceReexportEdge("@vendor/http", "http")] },
      },
      [["http", "@vendor/http"]],
      [["http", "*"]],
    ],
  ])(
    "keeps on the edge the package a re-export chain ends at, %s",
    async (_case, modules, origins, originNames) => {
      const [edge] = (await scanModules(modules)).imports.get(CONSUMER) ?? []
      expect(edge?.origins).toEqual(new Map(origins))
      expect(edge?.originNames).toEqual(
        originNames === undefined ? undefined : new Map(originNames),
      )
    },
  )

  it("hands the names the file declares itself beside the edges", async () => {
    const seen = await scanModules({
      [CONSUMER]: {
        ...consumerOf(named("./db.stub", "client")),
        exports: ["load"],
        classes: [{ name: "Cache", members: ["get"] }],
      },
      "src/db.stub": { exports: ["client"] },
    })
    expect(seen.declared.get(CONSUMER)).toEqual(expect.arrayContaining(["Cache", "load"]))
    expect(seen.declared.get(CONSUMER)).not.toContain("client")
  })

  it("hands a framework plugin the file's own edges", async () => {
    const seen = await scanModules({
      [CONSUMER]: consumerOf(named("./db.stub", "client")),
      "src/db.stub": { imports: [named("@vendor/orm", "Client")] },
    })
    expect(upstreamOf(seen.frameworkImports.get(CONSUMER))).toEqual([["./db.stub", null]])
  })
})

describe("scan — a statement's two readings of one name, as an effect plugin is handed them", () => {
  // As Python writes `from .pkg import client`: the name `pkg` declares, and the submodule.
  const consumer = consumerOf(
    importEdge({ source: "./pkg.stub", symbols: ["client"], line: 1 }),
    importEdge({ source: "./pkg/client.stub", symbols: "*", namespaceBinding: "client", line: 1 }),
  )
  const submodule = { imports: [named("@vendor/rpc", "Rpc")] }

  it.each<[string, StubModule, [string, string[] | "*", object | null][]]>([
    [
      "the named edge alone, where the module declares the name",
      { exports: ["client"], imports: [named("@vendor/http", "Http")] },
      [["./pkg.stub", ["client"], { client: ["@vendor/http"] }]],
    ],
    [
      "the named edge alone, where the module re-exports the name",
      { imports: [reexportEdge("@vendor/http", "client")] },
      [["./pkg.stub", ["client"], { client: ["@vendor/http"] }]],
    ],
    [
      "the submodule, where the module declares no such name",
      { imports: [named("@vendor/http", "Http")] },
      [
        ["./pkg.stub", [], null],
        ["./pkg/client.stub", "*", { "*": ["@vendor/rpc"] }],
      ],
    ],
  ])("hands %s", async (_case, pkg, expected) => {
    const seen = await scanModules({
      [CONSUMER]: consumer,
      "src/pkg.stub": pkg,
      "src/pkg/client.stub": submodule,
    })
    const edges = seen.imports.get(CONSUMER) ?? []
    expect(
      edges.map((edge) => [
        edge.source,
        edge.symbols,
        edge.upstream === undefined ? null : Object.fromEntries(edge.upstream),
      ]),
    ).toEqual(expected)
  })

  it("hands the named edge alone where the submodule is no workspace module", async () => {
    const seen = await scanModules({
      [CONSUMER]: consumer,
      "src/pkg.stub": { imports: [named("@vendor/http", "Http")] },
    })
    expect((seen.imports.get(CONSUMER) ?? []).map((edge) => edge.source)).toEqual(["./pkg.stub"])
  })

  it("hands a framework plugin both, as the file writes them", async () => {
    const seen = await scanModules({
      [CONSUMER]: consumer,
      "src/pkg.stub": { exports: ["client"] },
      "src/pkg/client.stub": submodule,
    })
    expect((seen.frameworkImports.get(CONSUMER) ?? []).map((edge) => edge.source)).toEqual([
      "./pkg.stub",
      "./pkg/client.stub",
    ])
  })
})

describe("scan — what an effect plugin is handed of an import a function makes", () => {
  it("hands each Symbol the imports its own body makes, over the module's of the same name", async () => {
    const seen = await scanModules({
      [CONSUMER]: consumerOf(
        named("./db.stub", "client"),
        importEdge({ source: "./other.stub", symbols: ["client"], bindsIn: "elsewhere", line: 2 }),
        importEdge({ source: "./own.stub", symbols: ["client"], bindsIn: "src_app_stub", line: 3 }),
      ),
    })
    expect((seen.imports.get(CONSUMER) ?? []).map((edge) => [edge.source, edge.symbols])).toEqual([
      ["./db.stub", []],
      ["./own.stub", ["client"]],
    ])
  })
})

describe("scan — a call of a method the workspace declares on the receiver's class", () => {
  const create = (receiverType: string): readonly CallCandidate[] => [
    makeCall({ target: "this.users.create", receiverType }),
  ]

  it.each<[string, StubModules]>([
    [
      "a class the file imports",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": { classes: [{ name: "Users", members: ["create"] }] },
      },
    ],
    [
      "a class the file declares",
      { [CONSUMER]: { classes: [{ name: "Users", members: ["create"] }], calls: create("Users") } },
    ],
    [
      "a class the module exports as its default",
      {
        [CONSUMER]: {
          imports: [named("./users.stub", "default as Users")],
          calls: create("Users"),
        },
        "src/users.stub": {
          classes: [{ name: "UsersService", members: ["create"], exported: "default" }],
        },
      },
    ],
    [
      "a class the module makes its `export =`, the module bound whole",
      {
        [CONSUMER]: { imports: [wholeModule("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          classes: [{ name: "UsersService", members: ["create"], exported: "assignment" }],
        },
      },
    ],
    [
      "a class the module makes its `export =`, imported as its default",
      {
        [CONSUMER]: {
          imports: [named("./users.stub", "default as Users")],
          calls: create("Users"),
        },
        "src/users.stub": {
          classes: [{ name: "UsersService", members: ["create"], exported: "assignment" }],
        },
      },
    ],
    [
      "a class behind a module whose `export =` names the module it binds whole",
      {
        [CONSUMER]: { imports: [wholeModule("./index.stub", "Users")], calls: create("Users") },
        "src/index.stub": {
          imports: [
            importEdge({
              ...wholeModule("./users.stub", "users"),
              reexports: [{ imported: "*", exported: "export=" }],
            }),
          ],
        },
        "src/users.stub": {
          classes: [{ name: "UsersService", members: ["create"], exported: "assignment" }],
        },
      },
    ],
    [
      "a class the module exports under the name an export clause gives it",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          classes: [{ name: "Service", members: ["create"], exported: { as: "Users" } }],
        },
      },
    ],
    [
      "a class imported under another name",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users as Repo")], calls: create("Repo") },
        "src/users.stub": { classes: [{ name: "Users", members: ["create"] }] },
      },
    ],
    [
      "a class a barrel re-exports by name",
      {
        [CONSUMER]: { imports: [named("./index.stub", "Users")], calls: create("Users") },
        "src/index.stub": { imports: [reexportEdge("./users.stub", "Users")] },
        "src/users.stub": { classes: [{ name: "Users", members: ["create"] }] },
      },
    ],
    [
      "a class a barrel's `export *` leads to",
      {
        [CONSUMER]: { imports: [named("./index.stub", "Users")], calls: create("Users") },
        "src/index.stub": { imports: [starReexportEdge("./users.stub")] },
        "src/users.stub": { classes: [{ name: "Users", members: ["create"] }] },
      },
    ],
    [
      "a class read through a namespace import",
      {
        [CONSUMER]: {
          imports: [importEdge({ source: "./users.stub", symbols: "*", namespaceBinding: "u" })],
          calls: create("u.Users"),
        },
        "src/users.stub": { classes: [{ name: "Users", members: ["create"] }] },
      },
    ],
    [
      "a method a workspace class it extends declares",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          imports: [named("./base.stub", "Base")],
          classes: [{ name: "Users", superclass: "Base", members: ["find"] }],
        },
        "src/base.stub": { classes: [{ name: "Base", members: ["create"] }] },
      },
    ],
  ])("leaves %s to call resolution", async (_case, modules) => {
    const seen = await scanModules(modules)
    expect(seen.asked.get(CONSUMER)).toBeUndefined()
  })

  it("asks a plugin that reads the workspace's methods, and tells it which calls are of one", async () => {
    const asked: Record<string, [string, boolean | undefined][]> = {
      reads: [],
      drops: [],
      other: [],
    }
    const recording = (name: string, into: string): EffectPlugin =>
      stubEffectsPlugin(name, (call) => {
        asked[into]?.push([call.target, call.workspaceMethod])
        return null
      })
    await writeModules(workspace, {
      [CONSUMER]: {
        classes: [{ name: "Users", members: ["create"] }],
        calls: [
          ...create("Users"),
          makeCall({ target: "this.users.find", receiverType: "Users", workspaceMethod: true }),
        ],
      },
    })
    await scanStubs(workspace.root, {
      languages: [moduleLanguage()],
      effects: [
        {
          ...recording("effects-other", "other"),
          dropsCall: (call) => {
            asked.drops?.push([call.target, call.workspaceMethod])
            return false
          },
        },
        { ...recording("effects-reads", "reads"), readsWorkspaceMethods: true },
      ],
    })
    expect(asked).toEqual({
      reads: [
        ["this.users.create", true],
        ["this.users.find", undefined],
      ],
      drops: [["this.users.find", undefined]],
      other: [["this.users.find", undefined]],
    })
  })

  it.each<[string, StubModules]>([
    [
      "a class whose method comes from a package class it extends",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Users", superclass: "Client", members: ["connect"] }],
        },
      },
    ],
    [
      "a type the workspace declares that is no class",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": { imports: [named("@vendor/orm", "Client")] },
      },
    ],
    [
      "a module bound whole that makes no class its `export =`",
      {
        [CONSUMER]: { imports: [wholeModule("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          classes: [{ name: "Users", members: ["create"], exported: "keyword" }],
        },
      },
    ],
    [
      "a class that declares other methods",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": { classes: [{ name: "Users", members: ["find"] }] },
      },
    ],
    [
      "a class that hides the method it inherits behind a field",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: create("Users") },
        "src/users.stub": {
          classes: [
            { name: "Users", superclass: "Base", fields: ["create"] },
            { name: "Base", members: ["create"] },
          ],
        },
      },
    ],
    [
      "two classes that extend each other",
      {
        [CONSUMER]: {
          classes: [
            { name: "A", superclass: "B" },
            { name: "B", superclass: "A" },
          ],
          calls: create("A"),
        },
      },
    ],
  ])("asks the effect plugins about %s", async (_case, modules) => {
    const seen = await scanModules(modules)
    expect(seen.asked.get(CONSUMER)).toEqual(["this.users.create"])
  })
})

describe("scan — what the workspace declares by the path a call writes", () => {
  const wholeOf = (source: string) => wholeModule(source, "billing")
  const charge = (target = "billing.charge", site: Partial<CallCandidate> = {}) => [
    makeCall({ target, ...site }),
  ]

  it.each<[string, StubModules, true | undefined]>([
    [
      "an export of a module the file imports whole",
      {
        [CONSUMER]: { imports: [wholeOf("./billing.stub")], calls: charge() },
        "src/billing.stub": { exports: ["charge"] },
      },
      true,
    ],
    [
      "one such a module passes on",
      {
        [CONSUMER]: { imports: [wholeOf("./barrel.stub")], calls: charge() },
        "src/barrel.stub": { imports: [starReexportEdge("./billing.stub")] },
        "src/billing.stub": { exports: ["charge"] },
      },
      true,
    ],
    [
      "one of a module another passes on whole",
      {
        [CONSUMER]: { imports: [named("./barrel.stub", "billing")], calls: charge() },
        "src/barrel.stub": { imports: [namespaceReexportEdge("./billing.stub", "billing")] },
        "src/billing.stub": { exports: ["charge"] },
      },
      true,
    ],
    [
      "a method of an object the file imports",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": { objects: [{ name: "billing", members: ["charge"] }] },
      },
      true,
    ],
    [
      "a method of the class an object the file imports is made from",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          imports: [named("./gateway.stub", "Gateway")],
          values: [{ name: "billing", type: "Gateway" }],
        },
        "src/gateway.stub": { classes: [{ name: "Gateway", members: ["charge"] }] },
      },
      true,
    ],
    [
      "a method of an object the file declares",
      { [CONSUMER]: { objects: [{ name: "billing", members: ["charge"] }], calls: charge() } },
      true,
    ],
    [
      "a function a module assigns to a member of its exports",
      {
        [CONSUMER]: { imports: [wholeOf("./billing.stub")], calls: charge() },
        "src/billing.stub": {
          functions: [{ name: "exports.charge", exported: { as: "charge" } }],
        },
      },
      true,
    ],
    [
      "a member the object a module exports gives a member of another object",
      {
        [CONSUMER]: { imports: [wholeOf("./barrel.stub")], calls: charge() },
        "src/barrel.stub": {
          imports: [named("./billing.stub", "billing")],
          exportsObject: { charge: "billing.charge" },
        },
        "src/billing.stub": { objects: [{ name: "billing", members: ["charge"] }] },
      },
      true,
    ],
    [
      "a member an object the file imports gives a function by its name",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          exports: ["charge"],
          objects: [{ name: "billing", holds: { charge: "charge" } }],
        },
      },
      true,
    ],
    [
      "a member of an object in an object of the file's own",
      {
        [CONSUMER]: {
          imports: [wholeOf("./billing.stub")],
          objects: [{ name: "services", holds: { "money.billing": "billing" } }],
          calls: charge("services.money.billing.charge"),
        },
        "src/billing.stub": { exports: ["charge"] },
      },
      true,
    ],
    [
      "a member of a class the file imports that holds a function",
      {
        [CONSUMER]: {
          imports: [named("./billing.stub", "Billing")],
          calls: charge("Billing.charge"),
        },
        "src/billing.stub": {
          imports: [named("@vendor/pay", "Client")],
          classes: [{ name: "Billing", superclass: "Client", staticFields: ["charge"] }],
        },
      },
      true,
    ],
    [
      "a static method of the class a module makes its exports",
      {
        [CONSUMER]: { imports: [wholeOf("./billing.stub")], calls: charge() },
        "src/billing.stub": {
          classes: [{ name: "Billing", statics: ["charge"], exported: "assignment" }],
        },
      },
      true,
    ],
    [
      "nothing for a member an object gives what a package exports",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          imports: [named("@vendor/pay", "charge")],
          objects: [{ name: "billing", holds: { charge: "charge" } }],
        },
      },
      undefined,
    ],
    [
      "nothing for a member two objects give one another",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          objects: [
            { name: "billing", holds: { charge: "refunds.charge" } },
            { name: "refunds", holds: { charge: "billing.charge" } },
          ],
        },
      },
      undefined,
    ],
    [
      "nothing for one each reads further into the other",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          objects: [
            { name: "billing", holds: { charge: "refunds.charge.card" } },
            { name: "refunds", holds: { charge: "billing.charge.card" } },
          ],
        },
      },
      undefined,
    ],
    [
      "nothing for a method that the instances of a class the file imports have",
      {
        [CONSUMER]: {
          imports: [named("./billing.stub", "Billing")],
          calls: charge("Billing.charge"),
        },
        "src/billing.stub": { classes: [{ name: "Billing", members: ["charge"] }] },
      },
      undefined,
    ],
    [
      "nothing for one that those of a class the file declares have",
      {
        [CONSUMER]: {
          classes: [{ name: "Billing", members: ["charge"] }],
          calls: charge("Billing.charge"),
        },
      },
      undefined,
    ],
    [
      "a static method a class inherits from another of the workspace's",
      {
        [CONSUMER]: {
          imports: [named("./billing.stub", "Billing")],
          classes: [{ name: "Invoices", superclass: "Billing" }],
          calls: charge("Invoices.charge"),
        },
        "src/billing.stub": { classes: [{ name: "Billing", statics: ["charge"] }] },
      },
      true,
    ],
    [
      "a static method of a class the file imports",
      {
        [CONSUMER]: {
          imports: [named("./billing.stub", "Billing")],
          calls: charge("Billing.charge"),
        },
        "src/billing.stub": { classes: [{ name: "Billing", statics: ["charge"] }] },
      },
      true,
    ],
    [
      "nothing for a name the module does not declare",
      {
        [CONSUMER]: { imports: [wholeOf("./billing.stub")], calls: charge() },
        "src/billing.stub": { exports: ["refund"] },
      },
      undefined,
    ],
    [
      "nothing for a member of what a package gives",
      {
        [CONSUMER]: { imports: [named("./billing.stub", "billing")], calls: charge() },
        "src/billing.stub": {
          imports: [named("@vendor/pay", "Client")],
          values: [{ name: "billing", type: "Client" }],
        },
      },
      undefined,
    ],
    [
      "nothing for a package's module",
      { [CONSUMER]: { imports: [wholeOf("@vendor/pay")], calls: charge() } },
      undefined,
    ],
    [
      "nothing for a name a nearer scope declares",
      {
        [CONSUMER]: {
          imports: [wholeOf("./billing.stub")],
          calls: charge("billing.charge", { localHead: true }),
        },
        "src/billing.stub": { exports: ["charge"] },
      },
      undefined,
    ],
    [
      "nothing a language plugin wrote itself",
      { [CONSUMER]: { calls: charge("billing.charge", { workspaceMember: true }) } },
      undefined,
    ],
  ])("marks %s", async (_case, modules, marked) => {
    const seen = await scanModules(modules)
    expect(seen.workspaceMembers.get(CONSUMER)).toEqual([marked])
  })
})

describe("scan — the package class a workspace class inherits the member called from", () => {
  const find = (receiverType: string, written?: PackageReference): readonly CallCandidate[] => [
    makeCall({
      target: "this.users.find",
      receiverType,
      ...(written === undefined ? {} : { inheritedFrom: written }),
    }),
  ]
  const extending = (superclass: string, ...imports: ImportEdge[]): StubModule => ({
    imports,
    classes: [{ name: "Users", superclass, members: ["save"] }],
  })
  const client = (written: string, imported = "Client"): PackageReference => ({
    written,
    source: "@vendor/orm",
    imported,
  })

  it.each<[string, StubModules, PackageReference | null]>([
    [
      "a class the file imports",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Client", named("@vendor/orm", "Client")),
      },
      client("Client"),
    ],
    [
      "a class the file declares, called through `this`",
      {
        [CONSUMER]: {
          ...extending("Client", named("@vendor/orm", "Client")),
          calls: [makeCall({ target: "this.find", receiverType: "Users" })],
        },
      },
      client("Client"),
    ],
    [
      "a package class imported under another name",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Base", named("@vendor/orm", "Client as Base")),
      },
      client("Base"),
    ],
    [
      "none for a static member the class gives a value of its own",
      {
        [CONSUMER]: {
          imports: [named("./users.stub", "Users")],
          calls: [makeCall({ target: "Users.find" })],
        },
        "src/users.stub": {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Users", superclass: "Client", staticFields: ["find"] }],
        },
      },
      null,
    ],
    [
      "a package's default export",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Client", named("@vendor/orm", "default as Client")),
      },
      client("Client", "default"),
    ],
    [
      "a package class read off a namespace import",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending(
          "orm.Client",
          importEdge({ source: "@vendor/orm", symbols: "*", namespaceBinding: "orm" }),
        ),
      },
      client("orm.Client", "*"),
    ],
    [
      "a package class a workspace barrel re-exports",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Client", named("./orm.stub", "Client")),
        "src/orm.stub": { imports: [reexportEdge("@vendor/orm", "Client")] },
      },
      client("Client"),
    ],
    [
      "a package class a workspace class between them extends",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Base", named("./base.stub", "Base")),
        "src/base.stub": {
          imports: [named("@vendor/orm", "Client as Model")],
          classes: [{ name: "Base", superclass: "Model", members: ["save"] }],
        },
      },
      client("Model"),
    ],
    [
      "a class that extends none",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": { classes: [{ name: "Users", members: ["save"] }] },
      },
      null,
    ],
    [
      "nothing for a member the class hides behind a field",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Users", superclass: "Client", fields: ["find"] }],
        },
      },
      null,
    ],
    [
      "a workspace class that extends none",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Base", named("./base.stub", "Base")),
        "src/base.stub": { classes: [{ name: "Base", members: ["save"] }] },
      },
      null,
    ],
    [
      "a superclass no import binds",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": extending("Client"),
      },
      null,
    ],
    [
      "a type the workspace declares that is no class",
      {
        [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
        "src/users.stub": { imports: [named("@vendor/orm", "Client")] },
      },
      null,
    ],
    [
      "a package's own class, which no workspace class stands in front of",
      {
        [CONSUMER]: { imports: [named("@vendor/orm", "Client")], calls: find("Client") },
      },
      null,
    ],
    [
      "one a language plugin wrote itself",
      {
        [CONSUMER]: {
          imports: [named("@vendor/orm", "Client")],
          calls: find("Client", client("Client")),
        },
      },
      null,
    ],
    [
      "an imported class the member is called on",
      {
        [CONSUMER]: {
          imports: [named("./users.stub", "Users")],
          calls: [makeCall({ target: "Users.find", importedReceiver: true })],
        },
        "src/users.stub": extending("Client", named("@vendor/orm", "Client")),
      },
      client("Client"),
    ],
    [
      "a class of a module bound whole, which the member is called on",
      {
        [CONSUMER]: {
          imports: [wholeModule("./users.stub", "models")],
          calls: [makeCall({ target: "models.Users.find", importedReceiver: true })],
        },
        "src/users.stub": extending("Client", named("@vendor/orm", "Client")),
      },
      client("Client"),
    ],
    [
      "a class of the file the member is called on",
      {
        [CONSUMER]: {
          ...extending("Client", named("@vendor/orm", "Client")),
          calls: [makeCall({ target: "Users.find" })],
        },
      },
      client("Client"),
    ],
    [
      "nothing for a static method the class called on declares",
      {
        [CONSUMER]: {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Users", superclass: "Client", statics: ["first"] }],
          calls: [makeCall({ target: "Users.first" })],
        },
      },
      null,
    ],
    [
      "nothing for one a workspace class it extends declares",
      {
        [CONSUMER]: {
          imports: [named("./base.stub", "Base")],
          classes: [{ name: "Users", superclass: "Base" }],
          calls: [makeCall({ target: "Users.first" })],
        },
        "src/base.stub": {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Base", superclass: "Client", statics: ["first"] }],
        },
      },
      null,
    ],
    [
      "a class whose instances alone have a method of the name",
      {
        [CONSUMER]: {
          ...extending("Client", named("@vendor/orm", "Client")),
          calls: [makeCall({ target: "Users.save" })],
        },
      },
      client("Client"),
    ],
    [
      "nothing for a name of the class a nearer scope declares",
      {
        [CONSUMER]: {
          ...extending("Client", named("@vendor/orm", "Client")),
          calls: [makeCall({ target: "Users.find", localHead: true })],
        },
      },
      null,
    ],
    [
      "nothing for the result of a call on the class",
      {
        [CONSUMER]: {
          ...extending("Client", named("@vendor/orm", "Client")),
          calls: [
            makeCall({
              target: "Users.scope.find",
              dynamicReceiver: true,
              receiverCall: { target: "Users.scope", line: 1 },
            }),
          ],
        },
      },
      null,
    ],
  ])("hands %s", async (_case, modules, inherited) => {
    const seen = await scanModules(modules)
    expect(seen.inherited.get(CONSUMER)).toEqual([inherited])
  })

  it.each<[string, Pick<StubModule, "caller">, ThisBinding, PackageReference | null]>([
    ["the class's own for a static member", { caller: "Users::first" }, "class", client("Client")],
    ["the class's own for its body", { caller: "Users" }, "class", client("Client")],
    ["nothing for a function outside a class", {}, "class", null],
    ["nothing for an instance no type is read of", { caller: "Users.save" }, "instance", null],
  ])("hands %s, for a call on `this`", async (_case, caller, thisBinding, inherited) => {
    const seen = await scanModules({
      [CONSUMER]: {
        imports: [named("@vendor/orm", "Client")],
        classes: [{ name: "Users", superclass: "Client", members: ["save"], statics: ["first"] }],
        calls: [makeCall({ target: "this.find", thisBinding })],
        ...caller,
      },
    })
    expect(seen.inherited.get(CONSUMER)).toEqual([inherited])
  })

  it.each<[string, StubModule["classes"], ThisBinding, PackageReference | null]>([
    [
      "what the class of a static member extends, whatever that member is called",
      [{ name: "Users", superclass: "Client", statics: ["find"] }],
      "class",
      client("Client"),
    ],
    [
      "what a class it extends does",
      [
        { name: "Users", superclass: "Base", statics: ["find"] },
        { name: "Base", superclass: "Client" },
      ],
      "class",
      client("Client"),
    ],
    [
      "nothing for a method a class it extends declares",
      [
        { name: "Users", superclass: "Base", statics: ["find"] },
        { name: "Base", superclass: "Client", statics: ["find"] },
      ],
      "class",
      null,
    ],
    [
      "nothing for an instance member",
      [{ name: "Users", superclass: "Client", statics: ["find"] }],
      "instance",
      null,
    ],
  ])("hands %s, for a call on `super`", async (_case, classes, thisBinding, inherited) => {
    const seen = await scanModules({
      [CONSUMER]: {
        imports: [named("@vendor/orm", "Client")],
        classes: classes ?? [],
        calls: [makeCall({ target: "super.find", thisBinding })],
        caller: "Users::find",
      },
    })
    expect(seen.inherited.get(CONSUMER)).toEqual([inherited])
  })

  it("says that the class is a package's where a package.json depends on it", async () => {
    const modules = {
      [CONSUMER]: { imports: [named("./users.stub", "Users")], calls: find("Users") },
      "src/users.stub": extending("Client", named("@vendor/orm", "Client")),
    }
    const seen = await scanModules(modules, undefined, true, {
      "package.json": { dependencies: { "@vendor/orm": "^1.0.0" } },
    })
    expect(seen.inherited.get(CONSUMER)).toEqual([{ ...client("Client"), external: true }])
  })
})

describe("scan — a module the chain reaches, read for its edges and its declarations", () => {
  it.each<[string, StubModules, string]>([
    [
      "the module a receiver's class is read from",
      {
        [CONSUMER]: {
          imports: [named("./users.stub", "Users")],
          calls: [makeCall({ target: "this.users.create", receiverType: "Users" })],
        },
        "src/users.stub": {
          imports: [named("@vendor/orm", "Client")],
          classes: [{ name: "Users", members: ["find"] }],
        },
      },
      "src/users.stub",
    ],
    [
      "an `export *` target",
      {
        [CONSUMER]: consumerOf(named("./index.stub", "client")),
        "src/index.stub": { imports: [starReexportEdge("./db.stub")] },
        "src/db.stub": { imports: [named("@vendor/orm", "Client")], exports: ["client"] },
      },
      "src/db.stub",
    ],
  ])("parses %s once for the chain, and once in its own turn", async (_case, modules, module) => {
    const recorder = newRecorder()
    await scanModules(modules, moduleLanguage({ aliases: ALIASES, recorder }))
    expect(recorder.parsed.filter((path) => path === module)).toHaveLength(2)
  })
})

describe("scan — what an imported name holds, as an effect plugin reads it", () => {
  const throughApi = makeCall({ target: "api.get", importedReceiver: true })

  function valuesOf(edges: readonly ImportEdge[] | undefined): [string, object | null][] {
    return (edges ?? []).map((edge) => [
      edge.source,
      edge.values === undefined ? null : Object.fromEntries(edge.values),
    ])
  }

  it.each<[string, StubModules, [string, object | null][]]>([
    [
      "the call a module holds the name in, where the statement reads it as a submodule too",
      {
        [CONSUMER]: {
          imports: [
            importEdge({ source: "./api.stub", symbols: ["api"], line: 1 }),
            importEdge({
              source: "./api/api.stub",
              symbols: "*",
              namespaceBinding: "api",
              line: 1,
            }),
          ],
          calls: [throughApi],
        },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
        "src/api/api.stub": {},
      },
      [
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "the call a module holds the name in, through its default import of a package",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
      },
      [
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "the type a module declares the name with, and a namespace import of the package",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [importEdge({ source: "@vendor/http", symbols: "*", namespaceBinding: "h" })],
          values: [{ name: "api", type: "h.Client" }],
        },
      },
      [
        [
          "./api.stub",
          { api: { type: { written: "h.Client", source: "@vendor/http", imported: "*" } } },
        ],
      ],
    ],
    [
      "a barrel's re-export, through to the module that declares the name",
      {
        [CONSUMER]: { imports: [named("./index.stub", "api")], calls: [throughApi] },
        "src/index.stub": { imports: [reexportEdge("./api.stub", "api")] },
        "src/api.stub": {
          imports: [named("@vendor/http", "Client")],
          values: [{ name: "api", type: "Client" }],
        },
      },
      [
        [
          "./index.stub",
          { api: { type: { written: "Client", source: "@vendor/http", imported: "Client" } } },
        ],
      ],
    ],
    [
      "the package a workspace module re-exports the call's name from, under the name it exports",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("./vendor.stub", "http")],
          values: [{ name: "api", call: "http.create" }],
        },
        "src/vendor.stub": { imports: [reexportEdge("@vendor/http", "default as http")] },
      },
      [
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "a call on what a third module holds, named from what that is",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("./base.stub", "client")],
          values: [{ name: "api", call: "client.scoped.at" }],
        },
        "src/base.stub": {
          imports: [named("@vendor/http", "Client")],
          values: [{ name: "client", call: "Client" }],
        },
      },
      [
        [
          "./api.stub",
          {
            api: {
              call: { written: "Client.scoped.at", source: "@vendor/http", imported: "Client" },
            },
          },
        ],
      ],
    ],
    [
      "a call on what a module bound whole declares with a type",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [wholeModule("./base.stub", "base")],
          values: [{ name: "api", call: "base.client.scoped" }],
        },
        "src/base.stub": {
          imports: [named("@vendor/http", "Client as HttpClient")],
          values: [{ name: "client", type: "HttpClient" }],
        },
      },
      [
        [
          "./api.stub",
          {
            api: {
              call: { written: "HttpClient.scoped", source: "@vendor/http", imported: "Client" },
            },
          },
        ],
      ],
    ],
    [
      "nothing for two modules that each hold a call on what the other holds",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("./base.stub", "client")],
          values: [{ name: "api", call: "client.scoped" }],
        },
        "src/base.stub": {
          imports: [named("./api.stub", "api")],
          values: [{ name: "client", call: "api.scoped" }],
        },
      },
      [["./api.stub", null]],
    ],
    [
      "a member read off a namespace import, under the member's name",
      {
        [CONSUMER]: {
          imports: [importEdge({ source: "./api.stub", symbols: "*", namespaceBinding: "lib" })],
          calls: [makeCall({ target: "lib.api.get", importedReceiver: true })],
        },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
      },
      [
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "the name a receiver's type is written as, a named import's or a member of a namespace import",
      {
        [CONSUMER]: {
          imports: [
            named("./user.stub", "User"),
            importEdge({ source: "./post.stub", symbols: "*", namespaceBinding: "posts" }),
          ],
          calls: [
            makeCall({ target: "user.save", receiverType: "User" }),
            makeCall({ target: "post.save", receiverType: "posts.Post" }),
          ],
        },
        "src/user.stub": {
          imports: [named("@vendor/odm", "default as odm")],
          values: [{ name: "User", call: "odm.model" }],
        },
        "src/post.stub": {
          imports: [named("@vendor/odm", "Model")],
          values: [{ name: "Post", type: "Model" }],
        },
      },
      [
        [
          "./user.stub",
          { User: { call: { written: "odm.model", source: "@vendor/odm", imported: "default" } } },
        ],
        [
          "./post.stub",
          { Post: { type: { written: "Model", source: "@vendor/odm", imported: "Model" } } },
        ],
      ],
    ],
    [
      "a default import a receiver's type is written as, under `default`",
      {
        [CONSUMER]: {
          imports: [named("./user.stub", "default as User")],
          calls: [makeCall({ target: "user.save", receiverType: "User" })],
        },
        "src/user.stub": {
          imports: [named("@vendor/odm", "default as odm")],
          values: [{ name: "User", call: "odm.model", exported: "default" }],
        },
      },
      [
        [
          "./user.stub",
          {
            default: { call: { written: "odm.model", source: "@vendor/odm", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "nothing for a receiver's type no import binds",
      {
        [CONSUMER]: {
          imports: [named("./user.stub", "Other")],
          calls: [makeCall({ target: "user.save", receiverType: "User" })],
        },
        "src/user.stub": {
          imports: [named("@vendor/odm", "default as odm")],
          values: [
            { name: "User", call: "odm.model" },
            { name: "Other", call: "odm.model" },
          ],
        },
      },
      [["./user.stub", null]],
    ],
    [
      "nothing for a receiver's type a package exports",
      {
        [CONSUMER]: {
          imports: [named("@vendor/odm", "Model")],
          calls: [makeCall({ target: "users.find", receiverType: "Model" })],
        },
      },
      [["@vendor/odm", null]],
    ],
    [
      "the type alone, where the declaration names one beside the call it holds",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http", "Client")],
          values: [{ name: "api", type: "Client", call: "http.create" }],
        },
      },
      [
        [
          "./api.stub",
          { api: { type: { written: "Client", source: "@vendor/http", imported: "Client" } } },
        ],
      ],
    ],
    [
      "nothing where the type the declaration names is the module's own, whatever call it holds",
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", type: "Api", call: "http.create" }],
        },
      },
      [["./api.stub", null]],
    ],
    [
      "nothing for a call the module makes of its own function, or of another workspace module's",
      {
        [CONSUMER]: {
          imports: [named("./api.stub", "api", "db")],
          calls: [throughApi, makeCall({ target: "db.query", importedReceiver: true })],
        },
        "src/api.stub": {
          imports: [named("./make.stub", "makeDb")],
          values: [
            { name: "api", call: "createApi" },
            { name: "db", call: "makeDb" },
          ],
        },
        "src/make.stub": { exports: ["makeDb"] },
      },
      [["./api.stub", null]],
    ],
    [
      "a name a call calls, by itself or as the member of a namespace import",
      {
        [CONSUMER]: {
          imports: [named("./api.stub", "api"), wholeModule("./api.stub", "lib")],
          calls: [makeCall({ target: "api" }), makeCall({ target: "lib.api" })],
        },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
      },
      [
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
        [
          "./api.stub",
          {
            api: { call: { written: "http.create", source: "@vendor/http", imported: "default" } },
          },
        ],
      ],
    ],
    [
      "nothing for a call of a name a scope declares over the import, or through one that may be",
      {
        [CONSUMER]: {
          imports: [named("./api.stub", "api")],
          calls: [makeCall({ target: "api", localHead: true }), makeCall({ target: "api.get" })],
        },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
      },
      [["./api.stub", null]],
    ],
  ])("reads %s", async (_case, modules, expected) => {
    const seen = await scanModules(modules)
    expect(valuesOf(seen.imports.get(CONSUMER))).toEqual(expected)
  })

  it.each<[string, NonNullable<StubModule["values"]>, ImportedValue | null]>([
    [
      "the call that gave it",
      [
        { name: "server", call: "connect" },
        { name: "db", call: "server.database" },
        { name: "api", call: "db.table" },
      ],
      {
        call: { written: "connect.database.table", source: "@vendor/http", imported: "connect" },
      },
    ],
    [
      "the type it is declared with",
      [
        { name: "db", type: "Client", call: "connect" },
        { name: "api", call: "db.table" },
      ],
      { call: { written: "Client.table", source: "@vendor/http", imported: "Client" } },
    ],
    [
      "the class it is constructed from in place",
      [{ name: "api", call: "<computed>.table", on: { receiverType: "Client" } }],
      { call: { written: "Client.table", source: "@vendor/http", imported: "Client" } },
    ],
    [
      "each call of a chain that starts from such a construction",
      [
        {
          name: "api",
          call: "<computed>.database.table",
          on: {
            receiverCall: { target: "<computed>.database", line: 1, receiverType: "Client" },
          },
        },
      ],
      {
        call: { written: "Client.database.table", source: "@vendor/http", imported: "Client" },
        receiverCall: { target: "<computed>.database", line: 1, receiverType: "Client" },
      },
    ],
    [
      "nothing where each is made on the other",
      [
        { name: "db", call: "api.database" },
        { name: "api", call: "db.table" },
      ],
      null,
    ],
  ])(
    "names a call made on another of the module's values by %s",
    async (_case, values, expected) => {
      const seen = await scanModules({
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": { imports: [named("@vendor/http", "connect", "Client")], values },
      })
      expect(valuesOf(seen.imports.get(CONSUMER))).toEqual([
        ["./api.stub", expected === null ? null : { api: expected }],
      ])
    },
  )

  it.each<[string, unknown, boolean]>([
    ["hands on what that call is handed", { argumentCount: 1, literalArgs: ["/api"] }, true],
    ["leaves out what is no list of arguments", { argumentCount: 1, literalArgs: "/api" }, false],
  ])("%s", async (_case, args, handed) => {
    const seen = await scanModules({
      [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
      "src/api.stub": {
        imports: [named("@vendor/http", "create")],
        values: [{ name: "api", call: "create", args }],
      },
    })
    const call = { written: "create", source: "@vendor/http", imported: "create" }
    expect(valuesOf(seen.imports.get(CONSUMER))).toEqual([
      ["./api.stub", { api: { call, ...(handed ? { args } : {}) } }],
    ])
  })

  it.each<[string, Partial<CallCandidate> & { target: string }]>([
    ["gave its receiver", { target: "rows.get", receiverCall: { target: "api.table", line: 1 } }],
    [
      "gave what gave its receiver",
      {
        target: "rows.get",
        receiverAwaitedCall: {
          target: "table.rows",
          line: 1,
          receiverCall: { target: "api.table", line: 1 },
        },
      },
    ],
    ["gave what it calls", { target: "get", calleeCall: { target: "api.getter", line: 1 } }],
    [
      "promised what it calls",
      { target: "get", calleeAwaitedCall: { target: "api.getter", line: 1 } },
    ],
  ])("reads the name that the call which %s is made on", async (_case, call) => {
    const seen = await scanModules({
      [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [makeCall(call)] },
      "src/api.stub": {
        imports: [named("@vendor/http", "create")],
        values: [{ name: "api", call: "create" }],
      },
    })
    expect(valuesOf(seen.imports.get(CONSUMER))).toEqual([
      [
        "./api.stub",
        { api: { call: { written: "create", source: "@vendor/http", imported: "create" } } },
      ],
    ])
  })

  const create: PackageReference = {
    written: "create",
    source: "@vendor/http",
    imported: "create",
  }

  it.each<[string, StubModules, ImportedResult | null]>([
    [
      "of its own",
      {
        "src/api.stub": {
          imports: [named("@vendor/http", "create")],
          values: [
            { name: "client", call: "create" },
            { name: "api", call: "client", args: { argumentCount: 1, literalArgs: ["/v1"] } },
          ],
        },
      },
      {
        callee: { call: create },
        written: "client",
        args: { argumentCount: 1, literalArgs: ["/v1"] },
      },
    ],
    [
      "declared with a type",
      {
        "src/api.stub": {
          imports: [named("@vendor/http", "Client")],
          values: [
            { name: "client", type: "Client" },
            { name: "api", call: "client" },
          ],
        },
      },
      {
        callee: { type: { written: "Client", source: "@vendor/http", imported: "Client" } },
        written: "client",
      },
    ],
    [
      "of another module's",
      {
        "src/api.stub": {
          imports: [named("./client.stub", "client")],
          values: [{ name: "api", call: "client" }],
        },
        "src/client.stub": {
          imports: [named("@vendor/http", "create")],
          values: [{ name: "client", call: "create" }],
        },
      },
      { callee: { call: create }, written: "client" },
    ],
    [
      "that holds nothing of a package's",
      {
        "src/api.stub": {
          exports: ["create"],
          values: [
            { name: "client", call: "create" },
            { name: "api", call: "client" },
          ],
        },
      },
      null,
    ],
    ["that is itself", { "src/api.stub": { values: [{ name: "api", call: "api" }] } }, null],
  ])("says what a name holds the result of calling a value %s", async (_case, modules, result) => {
    const seen = await scanModules({
      [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
      ...modules,
    })
    const [edge] = seen.imports.get(CONSUMER) ?? []
    expect(edge?.values).toBeUndefined()
    expect(edge?.results?.get("api") ?? null).toEqual(result)
  })

  it("reads nothing where no loaded plugin reads it", async () => {
    const seen = await scanModules(
      {
        [CONSUMER]: { imports: [named("./api.stub", "api")], calls: [throughApi] },
        "src/api.stub": {
          imports: [named("@vendor/http", "default as http")],
          values: [{ name: "api", call: "http.create" }],
        },
      },
      moduleLanguage({ aliases: ALIASES }),
      false,
    )
    expect(valuesOf(seen.imports.get(CONSUMER))).toEqual([["./api.stub", null]])
  })
})

describe("scan — what a variable the file itself declares holds, as an effect plugin reads it", () => {
  const kitty = makeCall({ target: "kitty.save", receiverType: "Cat" })
  const ODM = named("@vendor/odm", "default as odm", "Model")

  it.each<[string, StubModule, ImportedValue | null]>([
    [
      "the call it holds the result of, through the file's import of a package",
      { imports: [ODM], values: [{ name: "Cat", call: "odm.model" }], calls: [kitty] },
      { call: { written: "odm.model", source: "@vendor/odm", imported: "default" } },
    ],
    [
      "the type it is declared with",
      { imports: [ODM], values: [{ name: "Cat", type: "Model" }], calls: [kitty] },
      { type: { written: "Model", source: "@vendor/odm", imported: "Model" } },
    ],
    [
      "nothing for a call of the file's own function",
      { imports: [ODM], values: [{ name: "Cat", call: "makeModel" }], calls: [kitty] },
      null,
    ],
    [
      "nothing for a receiver's type the file declares no variable of",
      { imports: [ODM], values: [{ name: "Dog", call: "odm.model" }], calls: [kitty] },
      null,
    ],
    [
      "nothing a language plugin wrote itself",
      {
        imports: [ODM],
        calls: [
          {
            ...kitty,
            receiverTypeValue: {
              type: { written: "Model", source: "@vendor/odm", imported: "Model" },
            },
          },
        ],
      },
      null,
    ],
  ])("hands %s", async (_case, consumer, value) => {
    const seen = await scanModules({ [CONSUMER]: consumer })
    expect(seen.receiverTypeValues.get(CONSUMER)).toEqual([value])
  })

  it("hands nothing where no loaded plugin reads it", async () => {
    const seen = await scanModules(
      {
        [CONSUMER]: {
          imports: [ODM],
          values: [{ name: "Cat", call: "odm.model" }],
          calls: [kitty],
        },
      },
      moduleLanguage({ aliases: ALIASES }),
      false,
    )
    expect(seen.receiverTypeValues.get(CONSUMER)).toEqual([null])
  })
})

describe("scan — what the workspace declares a receiver's type as, as an effect plugin reads it", () => {
  const save = (receiverType: string): readonly CallCandidate[] => [
    makeCall({ target: "doc.save", receiverType }),
  ]

  it.each<[string, StubModules, TypeDeclaration | null]>([
    [
      "a class of the file",
      { [CONSUMER]: { classes: [{ name: "Cat" }], calls: save("Cat") } },
      "class",
    ],
    [
      "a class another module declares, through a barrel",
      {
        [CONSUMER]: { imports: [named("./barrel.stub", "Cat as Kitty")], calls: save("Kitty") },
        "src/barrel.stub": { imports: [starReexportEdge("./cat.stub")] },
        "src/cat.stub": { classes: [{ name: "Cat", exported: "keyword" }] },
      },
      "class",
    ],
    [
      "an interface another module declares",
      {
        [CONSUMER]: { imports: [named("./cat.stub", "Cat")], calls: save("Cat") },
        "src/cat.stub": { interfaces: ["Cat"] },
      },
      "type",
    ],
    [
      "a variable that shares its name with an interface",
      { [CONSUMER]: { interfaces: ["Cat"], values: [{ name: "Cat" }], calls: save("Cat") } },
      "value",
    ],
    [
      "a member of a variable another module declares",
      {
        [CONSUMER]: { imports: [named("./db.stub", "models")], calls: save("models.Cat") },
        "src/db.stub": { values: [{ name: "models" }] },
      },
      "value",
    ],
    [
      "a value a module assigns its exports",
      {
        [CONSUMER]: { imports: [wholeModule("./cat.stub", "Cat")], calls: save("Cat") },
        "src/cat.stub": {},
      },
      "value",
    ],
    [
      "a value a module assigns a member of its exports",
      {
        [CONSUMER]: { imports: [wholeModule("./models.stub", "db")], calls: save("db.Cat") },
        "src/models.stub": {},
      },
      "value",
    ],
    [
      "nothing for a member of a class",
      { [CONSUMER]: { classes: [{ name: "Cat" }], calls: save("Cat.Tail") } },
      null,
    ],
    [
      "nothing for a package's class, which a variable of the file requires",
      {
        [CONSUMER]: {
          imports: [named("@vendor/pdf", "Document")],
          values: [{ name: "Document" }],
          calls: save("Document"),
        },
      },
      null,
    ],
    [
      "nothing for a name a package may pass on",
      {
        [CONSUMER]: { imports: [named("./barrel.stub", "Cat")], calls: save("Cat") },
        "src/barrel.stub": { imports: [starReexportEdge("@vendor/odm")] },
      },
      null,
    ],
    ["nothing for a name nothing declares", { [CONSUMER]: { calls: save("Cat") } }, null],
    [
      "nothing a language plugin wrote itself",
      {
        [CONSUMER]: {
          calls: save("Cat").map((call) => ({ ...call, receiverTypeDeclaration: "class" })),
        },
      },
      null,
    ],
  ])("hands %s", async (_case, modules, declared) => {
    const seen = await scanModules(modules)
    expect(seen.typeDeclarations.get(CONSUMER)).toEqual([[declared, null]])
  })

  it("hands nothing for a module that cannot be read", async () => {
    const seen = await scanModules(
      {
        [CONSUMER]: { imports: [named("./cat.stub", "Cat")], calls: save("Cat") },
        "src/cat.stub": { classes: [{ name: "Cat" }] },
      },
      moduleLanguage({ unparsable: "src/cat.stub" }),
    )
    expect(seen.typeDeclarations.get(CONSUMER)).toEqual([[null, null]])
  })

  it("hands the same of the type the receiver is a member of", async () => {
    const seen = await scanModules({
      [CONSUMER]: {
        classes: [{ name: "Session" }],
        calls: [makeCall({ target: "session.user.subscribe", receiverRootType: "Session" })],
      },
    })
    expect(seen.typeDeclarations.get(CONSUMER)).toEqual([[null, "class"]])
  })
})

describe("scan — the workspace classes whose instances have the method called, as an effect plugin reads them", () => {
  const saved = (site: Partial<CallCandidate> = {}) => [makeCall({ target: "row.save", ...site })]
  const row: StubModule = { classes: [{ name: "Row", members: ["save"] }] }

  it.each<[string, StubModules, readonly string[] | undefined]>([
    ["one the file declares", { [CONSUMER]: { ...row, calls: saved() } }, ["Row"]],
    [
      "one it imports, by the name it has for it",
      {
        [CONSUMER]: { imports: [named("./row.stub", "Row as User")], calls: saved() },
        "src/row.stub": row,
      },
      ["User"],
    ],
    [
      "one that extends a class that declares it",
      {
        [CONSUMER]: {
          imports: [named("./row.stub", "Row")],
          classes: [{ name: "User", superclass: "Row" }],
          calls: saved(),
        },
        "src/row.stub": row,
      },
      ["User", "Row"],
    ],
    [
      "none for a static method",
      { [CONSUMER]: { classes: [{ name: "Row", statics: ["save"] }], calls: saved() } },
      undefined,
    ],
    [
      "none where a type says what the receiver is",
      { [CONSUMER]: { ...row, calls: saved({ receiverType: "Client" }) } },
      undefined,
    ],
  ])("hands %s", async (_case, modules, classes) => {
    const seen = await scanModules(modules)
    expect(seen.methodOf.get(CONSUMER)).toEqual([classes])
  })

  it("hands none where no loaded plugin reads it", async () => {
    const seen = await scanModules(
      { [CONSUMER]: { ...row, calls: saved() } },
      moduleLanguage({ aliases: ALIASES }),
      false,
    )
    expect(seen.methodOf.get(CONSUMER)).toEqual([undefined])
  })
})

describe("scan — what a language plugin writes of an edge", () => {
  it.each<[string, unknown]>([
    ["origins", new Map()],
    ["originNames", new Map()],
    ["upstream", new Map()],
    ["external", new Set()],
    ["values", new Map()],
    ["results", new Map()],
  ])("drops %s, which the scan alone sets", async (field, value) => {
    const written = { ...named("./missing.stub", "Client"), [field]: value }
    const seen = await scanModules({ [CONSUMER]: consumerOf(written) })
    expect(seen.imports.get(CONSUMER)?.[0]).not.toHaveProperty(field)
  })
})
