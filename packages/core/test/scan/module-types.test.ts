import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { importEdge, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { ECMASCRIPT_MODULE_LAYOUT, type MappedSpecifier } from "../../src/callgraph-specifier"
import {
  type ModuleTypesInput,
  moduleTypes,
  projectSurroundings,
} from "../../src/scan/module-types"

/** Each file's imports read off its text, a line `import "x"` each. */
function workspaceOf(
  sources: Readonly<Record<string, string>>,
  overrides: Partial<ModuleTypesInput> = {},
): ModuleTypesInput {
  const files = Object.entries(sources)
  return {
    fileContents: new Map(files.map(([file, content]) => [file, { content }])),
    files: new Set(files.map(([file]) => file)),
    importsByFile: new Map(
      files.map(([file, content]) => [
        file,
        [...content.matchAll(/import "([^"]+)"/g)].map(([, source = ""]) => importEdge({ source })),
      ]),
    ),
    specifierPaths: new Map(),
    packages: [],
    layoutOf: () => ECMASCRIPT_MODULE_LAYOUT,
    surroundings: "",
    ...overrides,
  }
}

const SOURCES = {
  "src/page.ts": 'import "./store"',
  "src/store.ts": 'import "./base"\nimport "@demo/kit"\nimport "@/aliased"',
  "src/base.ts": 'import "./store"\nexport {}',
  "src/aliased.ts": "export {}",
  "src/apart.ts": 'import "zod"',
  "packages/kit/src/index.ts": "export {}",
  "packages/kit/src/inner.ts": "export {}",
  "types/globals.d.ts": "interface Window {}",
}

const RESOLUTION: Partial<ModuleTypesInput> = {
  packages: [{ name: "@demo/kit", root: "packages/kit" }],
  specifierPaths: new Map([
    ["src/store.ts", new Map<string, MappedSpecifier>([["@/aliased", { paths: ["src/aliased"] }]])],
  ]),
}

/** The files whose types read otherwise after the edit. */
function movedBy(edit: Readonly<Record<string, string>>): string[] {
  const before = moduleTypes(workspaceOf(SOURCES, RESOLUTION))
  const after = moduleTypes(workspaceOf({ ...SOURCES, ...edit }, RESOLUTION))
  return Object.keys(SOURCES).filter((file) => before(file) !== after(file))
}

describe("moduleTypes", () => {
  const PAGE_AND_CYCLE = ["src/page.ts", "src/store.ts", "src/base.ts"]

  it.each<[string, Record<string, string>, string[]]>([
    ["nothing", {}, []],
    ["a file nothing imports", { "src/page.ts": "export const x = 1" }, ["src/page.ts"]],
    [
      "a file imported through others, in a cycle",
      { "src/base.ts": 'import "./store"\nexport class Base {}' },
      PAGE_AND_CYCLE,
    ],
    [
      "a file a path alias leads to",
      { "src/aliased.ts": "export class A {}" },
      [...PAGE_AND_CYCLE, "src/aliased.ts"],
    ],
    [
      "a file of a workspace package its entry may lead to",
      { "packages/kit/src/inner.ts": "export class Kit {}" },
      [...PAGE_AND_CYCLE, "packages/kit/src/inner.ts"],
    ],
    ["a declaration file", { "types/globals.d.ts": "" }, Object.keys(SOURCES)],
    [
      "a new script, which declares globals",
      { "src/new.ts": "class Shared {}" },
      Object.keys(SOURCES),
    ],
    ["a new module", { "src/new.ts": "export class Shared {}" }, []],
    [
      "a new CommonJS module",
      { "src/new.js": 'const fs = require("node:fs")\nclass Shared {}' },
      [],
    ],
    [
      "a new module that adds to the global scope",
      { "src/new.ts": "export {}\ndeclare global {\n  interface Window {}\n}" },
      Object.keys(SOURCES),
    ],
  ])("names anew the types that rest on an edit to %s", (_, edit, moved) => {
    expect(movedBy(edit).sort()).toEqual([...moved].sort())
  })

  it.each([
    ["maps to nothing the scan knows of", {}, true],
    ["a path mapping leads to a file", { "#lib/base": { paths: ["src/apart"] } }, false],
  ])("names nothing for a subpath import only where it %s", (_, mapped, unnamed) => {
    const typesOf = moduleTypes(
      workspaceOf(
        { ...SOURCES, "src/user.ts": 'import "#lib/base"' },
        { specifierPaths: new Map([["src/user.ts", new Map(Object.entries(mapped))]]) },
      ),
    )

    expect(typesOf("src/user.ts") === null).toBe(unnamed)
    expect(typesOf("src/apart.ts")).not.toBeNull()
  })

  it("names nothing for a file of a language with modules of another kind", () => {
    const python = { ...ECMASCRIPT_MODULE_LAYOUT, extensions: [".py"] }
    const typesOf = moduleTypes(
      workspaceOf(
        { ...SOURCES, "app/main.py": "" },
        { layoutOf: (file) => (file.endsWith(".py") ? python : ECMASCRIPT_MODULE_LAYOUT) },
      ),
    )

    expect(typesOf("app/main.py")).toBeNull()
    expect(typesOf("src/apart.ts")).not.toBeNull()
  })

  it("names nothing where what surrounds the modules is not known", () => {
    expect(moduleTypes(workspaceOf(SOURCES, { surroundings: null }))("src/apart.ts")).toBeNull()
  })

  it("names nothing where an import leads to a file that was not extracted", () => {
    const { fileContents, ...rest } = workspaceOf(SOURCES, RESOLUTION)
    const extracted = new Map([...fileContents].filter(([file]) => file !== "src/base.ts"))
    const typesOf = moduleTypes({ ...rest, fileContents: extracted })

    expect(typesOf("src/page.ts")).toBeNull()
    expect(typesOf("src/apart.ts")).not.toBeNull()
  })

  it("names every type anew once what surrounds the modules changes", () => {
    const [before, after] = ["one", "another"].map((surroundings) =>
      moduleTypes(workspaceOf(SOURCES, { surroundings })),
    )

    expect(before?.("src/apart.ts")).not.toBe(after?.("src/apart.ts"))
  })
})

describe("projectSurroundings", () => {
  const workspace = useScratchWorkspace("project-surroundings")

  it("names the project files by path and text, a deleted one included", async () => {
    const named = () => projectSurroundings(workspace.root, ["a/tsconfig.json", "tsconfig.json"])
    const names = [await named()]
    await workspace.writeSource("tsconfig.json", "{}")
    names.push(await named())
    await writeFile(join(workspace.root, "tsconfig.json"), '{"files":[]}')
    names.push(await named())

    expect(new Set(names).size).toBe(3)
    expect(await named()).toBe(names[2])
  })

  it("names nothing where one of them cannot be read", async () => {
    await workspace.writeSource("tsconfig.json", "{}")
    await mkdir(join(workspace.root, "package.json"))

    expect(await projectSurroundings(workspace.root, ["package.json", "tsconfig.json"])).toBeNull()
  })

  it("names them the same in a checkout that ends their lines with CRLF", async () => {
    const named = () => projectSurroundings(workspace.root, ["tsconfig.json"])
    await workspace.writeSource("tsconfig.json", '{\n  "files": []\n}\n')
    const before = await named()
    await workspace.writeSource("tsconfig.json", '{\r\n  "files": []\r\n}\r\n')

    expect(await named()).toBe(before)
  })
})
