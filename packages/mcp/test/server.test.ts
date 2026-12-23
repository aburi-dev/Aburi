import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { editFile } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { call, ID, irOf, useServer } from "./server"
import { aburi, BUNDLED_BIN, editService, SERVICE_PATH, writeRepository } from "./workspace"

const { workspace, cli, connected } = useServer()

describe("the aburi MCP server", () => {
  it("lists its five tools, each with an input and an output schema", async () => {
    const client = await connected()
    const { tools } = await client.listTools()

    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "component",
      "diff",
      "explain",
      "scan",
      "workspace",
    ])
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object")
      expect(tool.outputSchema?.type).toBe("object")
    }
  })

  it("answers scan, workspace and component with what aburi scan prints and writes", async () => {
    await writeRepository(workspace)
    const alone = await aburi(workspace.root, ["scan", "--output-dir", cli.root, "--quiet"])
    const client = await connected()

    const scanned = await call(client, "scan")
    expect(scanned.isError).toBe(false)
    expect(scanned.structured.scan).toBe("scan-1")
    expect(scanned.structured.components).toEqual(["api", "web"])
    expect(scanned.structured.runs.map((run) => run.bin)).toEqual([BUNDLED_BIN])
    expect(scanned.text).toBe(alone.stdout)

    const overview = await call(client, "workspace", { scan: "scan-1" })
    expect(overview.text).toBe(await readFile(join(cli.root, "workspace.md"), "utf8"))
    for (const id of ["api", "web"]) {
      const page = await call(client, "component", { id, scan: "scan-1" })
      expect(page.text).toBe(await readFile(join(cli.root, "components", `${id}.md`), "utf8"))
      expect(page.structured.runs).toEqual([])
    }
  })

  it.each(["json", "md"])(
    "answers scan, workspace and diff whatever the config's output.format, here %s, leaves out",
    async (format) => {
      await writeRepository(workspace, { output: { format } })
      await editService(workspace.root)
      const client = await connected()

      const scanned = await call(client, "scan")
      expect(scanned.isError).toBe(false)
      expect(scanned.structured.components).toEqual(["api", "web"])
      const overview = await call(client, "workspace", { scan: "scan-1" })
      expect(overview.isError).toBe(false)
      expect(overview.text.split("\n", 1)[0]).toBe("# Workspace")
      const markdown = await call(client, "diff", { refspec: "HEAD..HEAD" })
      const json = await call(client, "diff", { refspec: "HEAD..HEAD", format: "json" })
      expect([markdown.isError, json.isError]).toEqual([false, false])
      expect(markdown.text.split("\n", 1)[0]).toBe("# Aburi diff: `HEAD`..`HEAD`")
      expect(JSON.parse(json.text).symbols).not.toEqual([])
    },
  )

  it.each([
    [ID, 0],
    ["pkgs/api/src/invoice.service.ts", 0],
    ["InvoiceService.create", 0],
    ["InvoiceService.cre", 2],
    ["InvoiceService.create*", 0],
  ])("answers explain %s with what aburi explain prints", async (target, exitCode) => {
    await writeRepository(workspace)
    const client = await connected()
    const explained = await call(client, "explain", { target })
    const alone = await aburi(workspace.root, ["explain", target, "--ir", irOf(explained)])

    expect(explained.isError).toBe(false)
    expect(explained.text).toBe(alone.stdout)
    expect(explained.structured.runs.map((run) => run.exitCode)).toEqual([0, exitCode])
  })

  it("caps an explain at 65536 bytes, or at the maxBytes it is given, as aburi explain does", async () => {
    await writeRepository(workspace)
    const client = await connected()

    const unasked = await call(client, "explain", { target: "*" })
    const asked = await call(client, "explain", { target: "*", maxBytes: 300, scan: "scan-1" })
    const alone = await aburi(workspace.root, [
      "explain",
      "*",
      "--ir",
      irOf(unasked),
      "--max-bytes",
      "300",
    ])

    expect(unasked.structured.runs[1]?.argv).toEqual(
      expect.arrayContaining(["--max-bytes", "65536"]),
    )
    expect(asked.isError).toBe(false)
    expect(asked.text).toBe(alone.stdout)
    expect(asked.text).toMatch(/^> ⚠ \*\*The first (\d+ )?of \d+ Symbols that match "\*"/)
  })

  it("answers explain naming a scan from that scan, whatever the tree says since", async () => {
    await writeRepository(workspace)
    const client = await connected()
    const scanned = await call(client, "scan")
    const before = await aburi(workspace.root, ["explain", ID, "--ir", irOf(scanned)])
    await editFile(
      join(workspace.root, SERVICE_PATH),
      "create(total: number)",
      "create(total: number, currency: string)",
    )
    const listed = await readdir(workspace.root)

    const named = await call(client, "explain", { target: ID, scan: "scan-1" })
    expect(named.text).toBe(before.stdout)
    expect(named.text).not.toContain("currency")
    expect(named.structured.runs).toHaveLength(1)
    expect(await readdir(workspace.root)).toEqual(listed)
    expect((await call(client, "explain", { target: ID })).text).toContain("currency")
  })

  it("fails an explain nothing matches, with what aburi explain says", async () => {
    await writeRepository(workspace)
    const client = await connected()
    const explained = await call(client, "explain", { target: "nothingNamedThis" })

    expect(explained.isError).toBe(true)
    expect(explained.text).toContain('No matches for "nothingNamedThis"')
    expect(explained.structured.scan).toBe("scan-1")
    expect(explained.structured.runs).toHaveLength(2)
  })

  it.each(["--output", "--config", "-x"])(
    "explains %s as a target, never as an option of aburi explain",
    async (target) => {
      await writeRepository(workspace)
      const client = await connected()
      await call(client, "scan")
      const listed = await readdir(workspace.root)
      const explained = await call(client, "explain", { target, scan: "scan-1" })

      expect(explained.isError).toBe(true)
      expect(explained.text).toContain(`No matches for "${target}"`)
      expect(await readdir(workspace.root)).toEqual(listed)
    },
  )

  it("scans afresh for each question that names no scan, and says which it read", async () => {
    await writeRepository(workspace)
    const client = await connected()

    expect((await call(client, "workspace")).structured.scan).toBe("scan-1")
    expect((await call(client, "explain", { target: ID })).structured.scan).toBe("scan-2")
  })
})
