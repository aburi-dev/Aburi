import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import {
  commitAll,
  gitTestEnv,
  headings,
  initRepository,
  sectionOf,
  useScratchWorkspace,
} from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { EXIT } from "../../src"
import { defaultOutput } from "../workspace"
import { removeWorktreeTempDirs, runBin, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("package-exports")

const HEADING = "## 📤 Package exports"
const BASE_ENTRY = 'export { load, save } from "./db"\n'

useBuiltBin()

beforeEach(async () => {
  const manifest = { name: "lib", version: "1.0.0", exports: { ".": "./src/index.ts" } }
  await workspace.writeSource("package.json", JSON.stringify(manifest))
  await workspace.writeSource("aburi.json", '{"languages":["lang-typescript"]}\n')
  await workspace.writeSource(
    "src/db.ts",
    "export function save(a: number) { return a + 1 }\nexport function load(a: number) { return a + 2 }\n",
  )
  await workspace.writeSource("src/other.ts", "export function save(a: number) { return a - 1 }\n")
  await workspace.writeSource("src/index.ts", BASE_ENTRY)
  await initRepository(workspace.root)
  await commitAll(workspace.root, "base")
  return () => removeWorktreeTempDirs(workspace.root)
})

async function diffOfEntry(source: string, files: Readonly<Record<string, string>> = {}) {
  for (const [path, text] of Object.entries(files)) await workspace.writeSource(path, text)
  await workspace.writeSource("src/index.ts", source)
  return diffOfLastEdit()
}

async function diffOfLastEdit() {
  await commitAll(workspace.root, "entry")
  const run = await runBin(
    workspace.root,
    ["diff", "HEAD~1..HEAD", "--fail-on", "removed,api-changed"],
    gitTestEnv(workspace.root),
  )
  const report = await readFile(defaultOutput(workspace.root, "diff.md"), "utf8")
  return { ...run, report }
}

describe("aburi diff — what a package's entry point exports", () => {
  it.each<[string, string, string[], string[]]>([
    [
      "a re-export removed",
      'export { save } from "./db"\n',
      ["- export     load → src/db.ts#load"],
      ["  lib export load lost (src/index.ts)"],
    ],
    [
      "a re-export pointed at another file's declaration",
      'export { load } from "./db"\nexport { save } from "./other"\n',
      ["- export     save → src/db.ts#save", "+ export     save → src/other.ts#save"],
      ["  lib export save led elsewhere (src/index.ts)"],
    ],
    [
      "a star export of a file that declares less",
      'export * from "./other"\n',
      [
        "- export     load → src/db.ts#load",
        "- export     save → src/db.ts#save",
        "+ export     save → src/other.ts#save",
      ],
      ["  lib export load lost (src/index.ts)", "  lib export save led elsewhere (src/index.ts)"],
    ],
  ])(
    "stops an api-changed gate on %s, though no Symbol's API moved",
    async (_, entry, rows, named) => {
      const run = await diffOfEntry(entry)
      expect(run.code, run.stderr).toBe(EXIT.GATE)
      expect(run.stderr).toContain(
        `--fail-on api-changed tripped (observed: ${named.length} api-changed)`,
      )
      for (const line of named) expect(run.stderr).toContain(line)
      expect(headings(run.report)).toEqual([HEADING])
      expect(sectionOf(run.report, HEADING).filter((line) => /^[-+] export/.test(line))).toEqual(
        rows,
      )
    },
  )

  it("stops an api-changed gate on the deletion of the only entry point", async () => {
    await rm(join(workspace.root, "src/index.ts"))
    const run = await diffOfLastEdit()
    expect(run.code, run.stderr).toBe(EXIT.GATE)
    expect(run.stderr).toContain("  lib export load lost (src/index.ts)")
    expect(run.stderr).toContain("  lib export save lost (src/index.ts)")
  })

  it.each<[string, string, Record<string, string>]>([
    ["the same names re-exported by a star", 'export * from "./db"\n', {}],
    [
      "a name gained with the function it leads to",
      `${BASE_ENTRY}export { fresh } from "./fresh"\n`,
      { "src/fresh.ts": "export function fresh() { return 3 }\n" },
    ],
  ])("lets %s pass", async (_, entry, files) => {
    const run = await diffOfEntry(entry, files)
    expect(run.code, run.stderr).toBe(EXIT.SUCCESS)
  })
})
