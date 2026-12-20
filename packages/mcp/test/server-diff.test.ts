import { access, readFile } from "node:fs/promises"
import { join } from "node:path"
import { DEFAULT_OUTPUT_DIRNAME } from "@aburi/cli"
import { git, linkedWorktrees } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { call, ID, irOf, useServer } from "./server"
import { aburi, editService, SERVICE_PATH, writeRepository } from "./workspace"

const server = useServer()
const { workspace, cli, connected, leftInServer } = server

describe("the aburi MCP server", () => {
  it("diffs a refspec that reads as an option as a refspec, and refuses it", async () => {
    await writeRepository(workspace)
    const client = await connected()
    const report = await call(client, "diff", { refspec: "--config=/elsewhere/aburi.json" })

    expect(report.isError).toBe(true)
    expect(report.text).toContain(
      'diff argument "--config=/elsewhere/aburi.json" is not a valid ref spec',
    )
  })

  it("answers diff of the working tree with the report aburi diff writes, writing nothing there", async () => {
    await writeRepository(workspace)
    await editService(workspace.root)
    await aburi(workspace.root, [
      "diff",
      "HEAD..HEAD",
      "--output-dir",
      cli.root,
      "--format",
      "both",
    ])
    const client = await connected()

    const markdown = await call(client, "diff", { refspec: "HEAD..HEAD" })
    const json = await call(client, "diff", { refspec: "HEAD..HEAD", format: "json" })

    expect(markdown.isError).toBe(false)
    expect(markdown.text).toBe(await readFile(join(cli.root, "diff.md"), "utf8"))
    expect(json.text).toBe(await readFile(join(cli.root, "diff.json"), "utf8"))
    await expect(access(join(workspace.root, DEFAULT_OUTPUT_DIRNAME))).rejects.toThrow()
    expect(await git(["status", "--porcelain"], workspace.root)).toBe(` M ${SERVICE_PATH}\n`)
    expect(await linkedWorktrees(workspace.root)).toEqual([])
    expect(await leftInServer()).toEqual([])
  })

  it("scans the base with its own config when asked, and the diff names both", async () => {
    await writeRepository(workspace, { ignore: ["pkgs/web/**"] })
    await workspace.writeSource("aburi.json", JSON.stringify({ languages: ["lang-typescript"] }))
    const client = await connected()

    const diffed = await call(client, "diff", {
      refspec: "HEAD..HEAD",
      baseConfig: "base",
      format: "json",
    })

    expect(diffed.isError).toBe(false)
    const diff = JSON.parse(diffed.text) as DiffResult
    expect([diff.base.config, diff.head.config]).toEqual(["HEAD:aburi.json", "aburi.json"])
    expect(diff.summary.added).toBeGreaterThan(0)
  })

  it("answers diff of two scans with the report of the two IRs they wrote, named by their ids", async () => {
    await writeRepository(workspace)
    const client = await connected()
    const first = await call(client, "scan")
    await call(client, "diff", { refspec: "HEAD..HEAD" })
    await editService(workspace.root)
    const second = await call(client, "scan")
    const report = await call(client, "diff", { base: "scan-1", head: "scan-2" })
    const directory = server.open?.aburi.directory ?? ""
    await aburi(workspace.root, [
      "diff",
      "--base",
      irOf(first),
      "--head",
      irOf(second),
      "--output-dir",
      cli.root,
    ])

    expect(report.isError).toBe(false)
    expect(report.text).toBe(await readFile(join(cli.root, "diff.md"), "utf8"))
    expect(report.text).toContain("InvoiceService.create")
    expect(report.text.split("\n", 1)[0]).toBe(
      `# Aburi diff: \`${join(directory, "scan-1", "aburi.ir.json")}\`..\`${join(directory, "scan-2", "aburi.ir.json")}\``,
    )
  })

  it.each([{}, { FORCE_COLOR: "1" }])(
    "answers a diff whose failOn trips, with the gate on stderr uncoloured and exit 3, under %j",
    async (env) => {
      await writeRepository(workspace)
      await editService(workspace.root)
      const client = await connected(env)
      const report = await call(client, "diff", { refspec: "HEAD..HEAD", failOn: ["changed"] })

      expect(report.isError).toBe(false)
      expect(report.structured.runs[0]?.exitCode).toBe(3)
      expect(report.stderr).toMatch(/^aburi diff wrote on stderr \(exit 3\):\n/)
      expect(report.stderr).toContain("--fail-on changed tripped")
      expect(report.stderr).not.toContain("\u001b[")
    },
  )

  it("answers diff with the Slice holding a symbol, and fails for one no Slice holds", async () => {
    await writeRepository(workspace)
    await editService(workspace.root)
    const client = await connected()
    const held = await call(client, "diff", { refspec: "HEAD..HEAD", symbol: ID })
    const answer = JSON.parse(held.text) as {
      slice: { members: string[] }
      changes: { status: string }[]
    }
    const unheld = await call(client, "diff", {
      refspec: "HEAD..HEAD",
      symbol: "ts:pkgs/web/src/page.ts#renderInvoice",
    })

    expect(answer.slice.members).toContain(ID)
    expect(answer.changes.map((change) => change.status)).toContain("changed")
    expect(unheld.isError).toBe(true)
    expect(unheld.text).toBe('No Slice of this diff holds "ts:pkgs/web/src/page.ts#renderInvoice".')
  })
})
