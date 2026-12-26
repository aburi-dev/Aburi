import { component, irSchemaViolations, useScratchWorkspace } from "@aburi/test-support"
import type { PublicModule, PublicName } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("public-modules")

type Sources = Readonly<Record<string, string>>

/** What the one Component's `publicModules` records, over `sources` and its `publicApi`. */
async function publicModulesOf(
  sources: Sources,
  publicApi: readonly string[] = ["src/index.ts"],
): Promise<PublicModule[] | undefined> {
  for (const [path, source] of Object.entries(sources)) await workspace.writeSource(path, source)
  const { ir } = await scanTypeScript(
    workspace.root,
    {},
    {
      components: [component({ id: "lib", name: "lib", roots: ["."], publicApi: [...publicApi] })],
    },
  )
  expect(irSchemaViolations(ir)).toEqual([])
  return ir.components[0]?.publicModules
}

/** Each name of a module as `name → where it leads`. */
function spelled(names: readonly PublicName[]): string[] {
  return names.map(({ name, symbols, file, package: from, member, typeOnly }) => {
    const end = symbols?.join(" | ") ?? file ?? from ?? "?"
    const as = member === undefined ? "" : ` as ${member}`
    return `${name} → ${end}${as}${typeOnly === true ? " (type)" : ""}`
  })
}

const DB = "export function save() { return 1 }\nexport function load() { return 2 }\n"
const TYPES = "export interface Row { id: string }\nexport class Store {}\n"

describe("scan — the names a Component's entry points export", () => {
  it.each<[string, Sources, string[]]>([
    [
      "its own declarations, and nothing it keeps to itself",
      {
        "src/index.ts":
          "export function run() { return hidden() }\nfunction hidden() { return 1 }\nexport interface Options { a: string }\n",
      },
      ["Options → ts:src/index.ts#Options", "run → ts:src/index.ts#run"],
    ],
    [
      "a named re-export, under the name it is given",
      { "src/index.ts": 'export { save, load as read } from "./db"\n', "src/db.ts": DB },
      ["read → ts:src/db.ts#load", "save → ts:src/db.ts#save"],
    ],
    [
      "each name of a star export but the default",
      {
        "src/index.ts": 'export * from "./db"\n',
        "src/db.ts": `${DB}export default function open() { return 3 }\nfunction kept() { return 4 }\n`,
      },
      ["load → ts:src/db.ts#load", "save → ts:src/db.ts#save"],
    ],
    [
      "a star export through a second barrel, the entry's own name over it",
      {
        "src/index.ts": 'export * from "./barrel"\nexport function save() { return 9 }\n',
        "src/barrel.ts": 'export * from "./db"\n',
        "src/db.ts": DB,
      },
      ["load → ts:src/db.ts#load", "save → ts:src/index.ts#save"],
    ],
    [
      "both declarations two star exports disagree on",
      {
        "src/index.ts": 'export * from "./a"\nexport * from "./b"\n',
        "src/a.ts": "export function save() { return 1 }\n",
        "src/b.ts": "export function save() { return 2 }\n",
      },
      ["save → ts:src/a.ts#save | ts:src/b.ts#save"],
    ],
    [
      "an import it exports again, and a default export",
      {
        "src/index.ts": 'import { save } from "./db"\nexport { save }\nexport default save\n',
        "src/db.ts": DB,
      },
      ["default → ts:src/db.ts#save", "save → ts:src/db.ts#save"],
    ],
    [
      "a type as any other name, and a class exported as a type alone as that",
      {
        "src/index.ts": 'export type { Row, Store } from "./types"\n',
        "src/types.ts": TYPES,
      },
      ["Row → ts:src/types.ts#Row", "Store → ts:src/types.ts#Store (type)"],
    ],
    [
      "what `export type *` gives as types alone",
      { "src/index.ts": 'export type * from "./types"\n', "src/types.ts": TYPES },
      ["Row → ts:src/types.ts#Row", "Store → ts:src/types.ts#Store (type)"],
    ],
    [
      "a name of another package, and its star export as one entry",
      { "src/index.ts": 'export { z as schema } from "zod"\nexport * from "ws"\n' },
      ["* → ws", "schema → zod as z"],
    ],
    [
      "a name of a file no language plugin reads",
      { "src/index.ts": 'export { default as Button } from "./Button.astro"\n' },
      ["Button → src/Button.astro as default"],
    ],
    [
      "a name the module it leads to does not declare",
      { "src/index.ts": 'export { gone } from "./db"\n', "src/db.ts": DB },
      ["gone → src/db.ts"],
    ],
    [
      "a name whose re-exports loop",
      {
        "src/index.ts": 'export { a } from "./b"\n',
        "src/b.ts": 'export { a } from "./index"\n',
      },
      ["a → ?"],
    ],
    ["nothing, for a module that exports nothing", { "src/index.ts": "export {}\n" }, []],
    [
      "what CommonJS exports by name",
      { "src/index.ts": "function run() { return 1 }\nexports.run = run\n" },
      ["run → ts:src/index.ts#run"],
    ],
  ])("are %s", async (_label, sources, expected) => {
    const modules = await publicModulesOf(sources)
    expect(modules?.map(({ file }) => file)).toEqual(["src/index.ts"])
    expect(spelled(modules?.[0]?.names ?? [])).toEqual(expected)
  })

  it("lists a module exported whole under a name beside the entry, once however many name it", async () => {
    const modules = await publicModulesOf({
      "src/index.ts":
        'export * as db from "./db"\nimport * as store from "./db"\nexport { store }\n',
      "src/db.ts": `${DB}export * as self from "./index"\n`,
    })
    expect(modules?.map(({ file, names }) => [file, spelled(names)])).toEqual([
      [
        "src/db.ts",
        ["load → ts:src/db.ts#load", "save → ts:src/db.ts#save", "self → src/index.ts as *"],
      ],
      ["src/index.ts", ["db → src/db.ts as *", "store → src/db.ts as *"]],
    ])
  })

  it.each<[string, string[], string[] | undefined]>([
    ["a file it names, a test file included", ["src/a.test.ts"], ["src/a.test.ts"]],
    ["each file a glob matches outside test files", ["src/*.ts"], ["src/a.ts", "src/b.ts"]],
    ["a file two entries name, once", ["src/*.ts", "src/a.ts"], ["src/a.ts", "src/b.ts"]],
    ["no module, for a file the scan does not hold", ["dist/missing.js"], undefined],
    ["no module, for a Symbol id", ["ts:src/a.ts#a"], undefined],
  ])("are read from %s", async (_label, publicApi, files) => {
    const modules = await publicModulesOf(
      {
        "src/a.ts": "export const a = () => 1\n",
        "src/b.ts": "export const b = () => 2\n",
        "src/a.test.ts": "export const fixture = () => 3\n",
      },
      publicApi,
    )
    expect(modules?.map(({ file }) => file)).toEqual(files)
  })
})
