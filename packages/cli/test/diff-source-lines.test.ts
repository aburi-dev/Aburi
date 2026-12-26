import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { commitAll, git, initRepository, sectionOf, useScratchWorkspace } from "@aburi/test-support"
import type { DiffAnnotations } from "@aburi/types"
import { beforeEach, describe, expect, it } from "vitest"
import { type DiffReport, runDiff } from "../src"
import { diffIn } from "./run-diff"
import { scanSaying, writeDiffWorkspace, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("diff-source-lines")

const ORDERS = "src/orders.ts"
const BASE = `export async function deleteOrder(id: string): Promise<void> {
  await requireUser()
  await store.order.deleteMany({ where: { id } })
}

export function label(count: number): string {
  return tag("orders", count)
}
`
const HEAD = `export async function deleteOrder(id: string): Promise<void> {
  await store.order.deleteMany({})
}

export function label(count: number): string {
  return tag("order", count)
}
`
const HEADING = "## 📝 Other code changes"
const LEAD_IN = "_Code edited outside the API, rules, effects and middleware._"

/** The section of the report over `HEAD`, given the lines each entry's block holds. */
const sectionWith = (deleteOrder: string[], label: string[]) => [
  HEADING,
  "",
  LEAD_IN,
  "",
  "### `deleteOrder` *(function)*",
  "**File**: `src/orders.ts:1`",
  "",
  "```diff",
  "- calls      requireUser  # unresolved",
  ...deleteOrder,
  "```",
  "",
  "<details>",
  "<summary>1 symbol whose calls stayed the same</summary>",
  "",
  ...label,
  "",
  "</details>",
  "",
]
const WITH_LINES = sectionWith(
  [
    "- source     await requireUser()  base L2",
    "- source     await store.order.deleteMany({ where: { id } })  base L3",
    "+ source     await store.order.deleteMany({})  L2",
  ],
  [
    "### `label` *(function)*",
    "**File**: `src/orders.ts:5`",
    "",
    "```diff",
    '- source     return tag("orders", count)  base L7',
    '+ source     return tag("order", count)  L6',
    "```",
  ],
)

async function otherCode(report: DiffReport): Promise<string[]> {
  return sectionOf(await readFile(report.diffMdPath ?? "", "utf8"), HEADING)
}

describe("aburi diff — the source of an edit nothing extracted explains", () => {
  beforeEach(async () => {
    await initRepository(workspace.root)
    await writeDiffWorkspace(workspace.root, { [ORDERS]: BASE })
    await commitAll(workspace.root, "base")
  })

  it("is read from the two revisions, both checked out for the run", async () => {
    await writeFileAt(workspace.root, ORDERS, HEAD)
    await commitAll(workspace.root, "head")
    await git(["checkout", "--quiet", "HEAD~1"], workspace.root)

    const { report } = await diffIn(workspace.root, "HEAD..main")
    expect(await otherCode(report)).toEqual(WITH_LINES)
  })

  it("is read from the working tree where that is the head", async () => {
    await writeFileAt(workspace.root, ORDERS, HEAD)

    const { report } = await diffIn(workspace.root, "main..HEAD")
    expect(await otherCode(report)).toEqual(WITH_LINES)
  })

  it("follows a file git renamed, and starts where the text does under a byte-order mark", async () => {
    await git(["mv", ORDERS, "src/order.ts"], workspace.root)
    await writeFileAt(
      workspace.root,
      "src/order.ts",
      `\uFEFF${BASE.replace('"orders"', '"order"')}`,
    )
    await commitAll(workspace.root, "head")

    const { report } = await diffIn(workspace.root, "HEAD~1..HEAD")
    const markdown = await readFile(report.diffMdPath ?? "", "utf8")
    expect(sectionOf(markdown, "## 🔀 Moved + Changed")).toEqual(
      expect.arrayContaining([
        '- source     return tag("orders", count)  base L7',
        '+ source     return tag("order", count)  L7',
      ]),
    )
  })

  it("is written in the annotation of the entry that shows it", async () => {
    await writeFileAt(
      workspace.root,
      ORDERS,
      BASE.replace("label(count: number): string", "label(count: number): string | null").replace(
        '"orders"',
        '"order"',
      ),
    )
    await commitAll(workspace.root, "head")

    const { report } = await diffIn(workspace.root, "HEAD~1..HEAD", { annotations: true })
    const { annotations } = JSON.parse(
      await readFile(report.annotationsPath ?? "", "utf8"),
    ) as DiffAnnotations
    expect(annotations.map(({ title, lines }) => ({ title, lines }))).toEqual([
      {
        title: "label (function)",
        lines: [
          "- returns    string",
          "+ returns    string | null",
          "- source     export function label(count: number): string {  base L6",
          '- source     return tag("orders", count)  base L7',
          "+ source     export function label(count: number): string | null {  L6",
          '+ source     return tag("order", count)  L7',
        ],
      },
    ])
  })

  it("is not at hand over two IR files, which leaves the calls and the names", async () => {
    const base = await scanSaying(workspace.root, {
      outputDir: resolve(workspace.root, "out/base"),
    })
    await writeFileAt(workspace.root, ORDERS, HEAD)
    const head = await scanSaying(workspace.root, {
      outputDir: resolve(workspace.root, "out/head"),
    })

    const report = await runDiff({
      cwd: workspace.root,
      base: base.report.irPath ?? "",
      head: head.report.irPath ?? "",
      outputDir: resolve(workspace.root, "out"),
      warn: () => undefined,
    })
    expect(await otherCode(report)).toEqual(
      sectionWith([], ["- `label` *(function)* — `src/orders.ts:5`"]),
    )
  })
})
