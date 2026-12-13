import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { expressFrameworkPlugin } from "@aburi/framework-express"
import { nextFrameworkPlugin } from "@aburi/framework-next"
import { trpcFrameworkPlugin } from "@aburi/framework-trpc"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { projectDiff } from "@aburi/markdown-projection"
import { diffIRs, scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanFixture, useFixtureCheckout } from "./project"

const REPO_HEAD = `export function writeRecord(input: { amount: number }): { id: string; amount: number } {
  return { id: "r1", amount: input.amount }
}
`

const SVC_HEAD = `import { writeRecord } from "./repo"

export function saveRecordService(amount: number): { id: string; amount: number } {
  return writeRecord({ amount })
}
`

const CTL_HEAD = `import { saveRecordService } from "./svc"

export function handleRequest(payload: { amount: number }): { ok: boolean; id: string } {
  const record = saveRecordService(payload.amount)
  return { ok: true, id: record.id }
}
`

const fixture = useFixtureCheckout("slice-view-3layer")

async function writeHead(files: { repo: string; svc: string; ctl: string }): Promise<void> {
  await writeFile(resolve(fixture.root, "src/repo.ts"), files.repo, "utf8")
  await writeFile(resolve(fixture.root, "src/svc.ts"), files.svc, "utf8")
  await writeFile(resolve(fixture.root, "src/ctl.ts"), files.ctl, "utf8")
}

function sliceViewSection(md: string): string {
  const start = md.indexOf("🧵 Slice View")
  const nextSectionStart = md.indexOf("\n## ", start + 1)
  expect(start).toBeGreaterThan(0)
  expect(nextSectionStart).toBeGreaterThan(start)
  return md.slice(start, nextSectionStart)
}

describe("e2e slice-view — 3-layer feature addition clusters into 1 slice", () => {
  it("clusters ctl.handleRequest → svc.saveRecordService → repo.writeRecord as one Slice with 3 members", async () => {
    const baseScan = await scanFixture(fixture.root)
    await writeHead({ repo: REPO_HEAD, svc: SVC_HEAD, ctl: CTL_HEAD })
    const headScan = await scanFixture(fixture.root)

    const repoWrite = symbolById(headScan, "ts:src/repo.ts#writeRecord")
    const svcSave = symbolById(headScan, "ts:src/svc.ts#saveRecordService")
    const ctlHandle = symbolById(headScan, "ts:src/ctl.ts#handleRequest")

    const diff = diffIRs(baseScan.ir, headScan.ir)

    expect(diff.slices).toHaveLength(1)
    const slice = diff.slices[0]
    if (slice === undefined) throw new Error("unreachable: length 1 checked above")
    const memberIds = [ctlHandle.id, repoWrite.id, svcSave.id].sort()
    expect(slice.members).toEqual(memberIds)
    expect(slice.id).toBe(`slice:${memberIds[0]}`)

    const md = projectDiff(diff)
    expect(md).toContain("➕ Added")
    const section = sliceViewSection(md)
    expect(section).toContain("### From `handleRequest` (3 symbols)")
    expect(section).toContain(
      [
        "- `handleRequest` — new function · `ctl.ts:3`",
        "  - `saveRecordService` — new function · `svc.ts:3`",
        "    - `writeRecord` — new function · `repo.ts:1`",
      ].join("\n"),
    )

    expect(section).not.toContain("⚠")
    expect(headScan.ir.stats.callResolution?.unresolved).toEqual({
      localScope: 0,
      external: 0,
      dynamic: 0,
      ambiguous: 0,
      noMatch: 0,
    })
  })

  it("marks the singleton an unresolved call splits off", async () => {
    const baseScan = await scanFixture(fixture.root)

    await writeHead({
      repo: REPO_HEAD,
      svc: `import { writeRecord } from "./repo"

export class RecordService {
  save(amount: number): { id: string; amount: number } {
    return writeRecord({ amount })
  }
}
`,
      ctl: `export function handleRequest(payload: { amount: number }): { ok: boolean } {
  getRecordService().save(payload.amount)
  return { ok: true }
}
`,
    })
    const headScan = await scanFixture(fixture.root)

    expect(headScan.unresolvedCalls.map((call) => call.target)).toContain("getRecordService.save")

    const diff = diffIRs(baseScan.ir, headScan.ir)

    const ctlSlice = diff.slices.find(
      (s) => s.members.length === 1 && s.members[0]?.endsWith("ctl.ts#handleRequest") === true,
    )
    expect(ctlSlice, "the unresolved call should split the controller off").toBeDefined()

    const section = sliceViewSection(projectDiff(diff))
    expect(section).toContain(
      "> ⚠ 1 call below names a changed symbol in another Slice but was not resolved to it",
    )
    expect(section).toContain(
      "- `handleRequest` — new function · `src/ctl.ts:1` · ⚠ unresolved call to `getRecordService.save`",
    )
  })
})

describe("e2e slice-view — a Slice named after the NestJS route it holds or is reached from", () => {
  const billing = useFixtureCheckout("nestjs-billing")

  interface Edit {
    readonly file: string
    readonly from: string
    readonly to: string
  }

  const serviceEdits: readonly Edit[] = [
    {
      file: "src/billing/billing.service.ts",
      from: 'invoice.status = "sent"',
      to: 'invoice.status = invoice.status === "void" ? "void" : "sent"',
    },
    {
      file: "src/billing/billing.service.ts",
      from: "return this.invoices.find((invoice) => invoice.id === id)",
      to: "return this.invoices.find((invoice) => invoice.id === id.trim())",
    },
  ]

  /** The headings of the Slices that are not standalone changes, after `edits`. */
  async function sliceHeadings(edits: readonly Edit[]): Promise<string[]> {
    const base = await scanFixture(billing.root)
    for (const { file, from, to } of edits) {
      const path = resolve(billing.root, file)
      const source = await readFile(path, "utf8")
      expect(source).toContain(from)
      await writeFile(path, source.replace(from, to), "utf8")
    }
    const head = await scanFixture(billing.root)
    const md = projectDiff(diffIRs(base.ir, head.ir), { head: head.ir })
    return sliceViewSection(md)
      .split("\n")
      .filter((line) => line.startsWith("### ") && line !== "### Standalone changes")
  }

  it("names a Slice the route reaches by the route's method and path", async () => {
    expect(await sliceHeadings(serviceEdits)).toEqual([
      "### Reached from `POST /billing/invoices/:id/send` (2 symbols)",
    ])
  })

  it("names a Slice that holds the route by it", async () => {
    const routeEdit: Edit = {
      file: "src/billing/billing.controller.ts",
      from: "return this.billing.markSent(id)",
      to: "return this.billing.markSent(id.toLowerCase())",
    }
    expect(await sliceHeadings([...serviceEdits, routeEdit])).toEqual([
      "### `POST /billing/invoices/:id/send` (3 symbols)",
    ])
  })
})

describe("e2e slice-view — Slices named after Express, Next.js and tRPC entry points", () => {
  const workspace = useScratchWorkspace("slice-names")
  const lineup = {
    languages: [langTypescriptPlugin],
    frameworks: [expressFrameworkPlugin, nextFrameworkPlugin, trpcFrameworkPlugin],
  }

  async function writeAll(version: string): Promise<void> {
    await workspace.writeSource(
      "src/server.ts",
      `import express from "express"
const app = express()
app.post("/invoices/:id/refund", (req, res) => {
  res.send(refund(req.params.id) + "${version}")
})
function refund(id: string) {
  return \`${version} \${id}\`
}
`,
    )
    await workspace.writeSource(
      "app/api/invoices/[id]/route.ts",
      `export async function POST() {
  return Response.json(voidInvoice() + "${version}")
}
function voidInvoice() {
  return "${version}"
}
`,
    )
    await workspace.writeSource(
      "src/trpc.ts",
      `import { initTRPC } from "@trpc/server"
const t = initTRPC.create()
const publicProcedure = t.procedure
export const byId = publicProcedure.query(() => lookup() + "${version}")
function lookup() {
  return "${version}"
}
`,
    )
  }

  it("heads each Slice with its route or procedure", async () => {
    await workspace.writeSource(
      "package.json",
      JSON.stringify({
        dependencies: { express: "^5.0.0", next: "^15.0.0", "@trpc/server": "^11.0.0" },
      }),
    )
    await writeAll("base")
    const base = await scanWith(workspace.root, lineup)
    await writeAll("head")
    const head = await scanWith(workspace.root, lineup)

    const section = sliceViewSection(projectDiff(diffIRs(base.ir, head.ir), { head: head.ir }))
    expect(section.split("\n").filter((line) => line.startsWith("### "))).toEqual([
      "### `POST /api/invoices/[id]` (2 symbols)",
      "### `POST /invoices/:id/refund` (2 symbols)",
      "### `query byId` (2 symbols)",
    ])
  })
})
