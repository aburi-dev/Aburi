import { readFile } from "node:fs/promises"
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

const workspace = useScratchWorkspace("module-directives")

const HEADING = "## 🧭 Module directives"
const PAGE = "app/page.tsx"
const COMPONENT = "export default function Page() {\n  return null\n}\n"

useBuiltBin()

beforeEach(async () => {
  await workspace.writeSource("package.json", '{ "name": "web", "dependencies": { "next": "16" } }')
  await workspace.writeSource(
    "aburi.json",
    '{"languages":["lang-typescript"],"frameworks":["framework-next"]}\n',
  )
  await initRepository(workspace.root)
  return () => removeWorktreeTempDirs(workspace.root)
})

async function diffOfPage(before: string, after: string) {
  await workspace.writeSource(PAGE, before)
  await commitAll(workspace.root, "base")
  await workspace.writeSource(PAGE, after)
  await commitAll(workspace.root, "head")
  const run = await runBin(
    workspace.root,
    ["diff", "HEAD~1..HEAD", "--fail-on", "api-changed"],
    gitTestEnv(workspace.root),
  )
  return { ...run, report: await readFile(defaultOutput(workspace.root, "diff.md"), "utf8") }
}

describe("aburi diff — the directive a module opens with", () => {
  it.each([
    ["removed", `"use client"\n${COMPONENT}`, COMPONENT, "-", "lost"],
    ["added", COMPONENT, `'use client'\n${COMPONENT}`, "+", "gained"],
  ])(
    "stops an api-changed gate on one %s, though no Symbol changed",
    async (_, before, after, sign, did) => {
      const run = await diffOfPage(before, after)

      expect(run.code, run.stderr).toBe(EXIT.GATE)
      expect(run.stderr).toContain("--fail-on api-changed tripped (observed: 1 api-changed)")
      expect(run.stderr).toContain(`  ${PAGE} ${did} "use client"`)
      expect(headings(run.report)).toEqual([HEADING])
      expect(sectionOf(run.report, HEADING)).toContain(`${sign} directive  "use client"  # ${PAGE}`)
    },
  )

  it("lets one written with other quotes under a new comment pass", async () => {
    const run = await diffOfPage(
      `"use client"\n${COMPONENT}`,
      `// The landing page.\n'use client';\n${COMPONENT}`,
    )

    expect(run.code, run.stderr).toBe(EXIT.SUCCESS)
    expect(headings(run.report)).toEqual([])
  })
})
