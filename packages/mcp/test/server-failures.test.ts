import { readdir, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { CACHE_DIRNAME } from "@aburi/cli"
import { describe, expect, it } from "vitest"
import type { AburiServerOptions } from "../src"
import { call, checked, ID, irOf, useServer } from "./server"
import { BUNDLED_BIN, installWorkspaceCli, writeRepository } from "./workspace"

const server = useServer()
const { workspace, cli, connected } = server

describe("the aburi MCP server", () => {
  it.each<[string, Record<string, unknown>, string, number, string | undefined]>([
    [
      "component",
      { id: "billing", scan: "scan-1" },
      'scan-1 holds no component "billing"; it holds api, web.',
      0,
      "scan-1",
    ],
    [
      "component",
      { id: "billing" },
      'scan-2 holds no component "billing"; it holds api, web.',
      1,
      "scan-2",
    ],
    [
      "workspace",
      { scan: "scan-9" },
      'No scan is named "scan-9": this server has made scan-1.',
      0,
      undefined,
    ],
    [
      "diff",
      { base: "scan-1", head: "scan-2" },
      'No scan is named "scan-2": this server has made scan-1.',
      0,
      undefined,
    ],
  ])(
    "fails %s naming what does not exist, listing what does, with the runs and the scan it read",
    async (tool, args, reason, runs, scan) => {
      await writeRepository(workspace)
      const client = await connected()
      await call(client, "scan")
      const answer = await call(client, tool, args)

      expect(answer.isError).toBe(true)
      expect(answer.text).toBe(reason)
      expect(answer.structured.runs).toHaveLength(runs)
      expect(answer.structured.scan).toBe(scan)
      expect(await checked(client, tool, answer)).toMatchObject({ valid: true })
    },
  )

  describe.each<[string, () => Promise<Partial<AburiServerOptions>>]>([
    [
      "whose language plugin cannot be loaded",
      async () => {
        await writeRepository(workspace, { languages: ["./absent-plugin.mjs"] })
        return {}
      },
    ],
    [
      "whose own aburi has a package.json that does not parse",
      async () => {
        await writeRepository(workspace)
        await workspace.writeSource("node_modules/@aburi/cli/package.json", "{")
        return {}
      },
    ],
    ["that is not there", async () => ({ cwd: join(cli.root, "absent") })],
    [
      "that is a file",
      async () => {
        await cli.writeSource("file", "")
        return { cwd: join(cli.root, "file") }
      },
    ],
  ])("a call about a workspace %s", (_, prepare) => {
    it.each<[string, Record<string, unknown>]>([
      ["scan", {}],
      ["workspace", {}],
      ["component", { id: "api" }],
      ["explain", { target: ID }],
      ["diff", { refspec: "HEAD..HEAD" }],
    ])("fails %s %j with a structured result its output schema admits", async (tool, args) => {
      const client = await connected({}, await prepare())

      const answer = await call(client, tool, args)

      expect(answer.isError).toBe(true)
      expect(await checked(client, tool, answer)).toMatchObject({ valid: true })
    })
  })

  it.each<[string, string, boolean, string | undefined]>([
    ["scan", "removed", false, undefined],
    ["scan", "removed and a file written in its place", true, undefined],
    ["explain of an earlier scan", "removed", false, "scan-1"],
  ])(
    "fails %s once the directory it answers about is %s, naming the directory",
    async (_, __, replaced, scan) => {
      if (scan !== undefined) await writeRepository(workspace)
      const client = await connected()
      if (scan !== undefined) await call(client, "scan")
      await rm(workspace.root, { recursive: true })
      if (replaced) await writeFile(workspace.root, "")

      const answer =
        scan === undefined
          ? await call(client, "scan")
          : await call(client, "explain", { target: ID, scan })

      expect(answer.isError).toBe(true)
      expect(answer.text).toBe(
        `aburi cannot start in ${workspace.root}: it ${replaced ? "is not a directory" : "does not exist"}.`,
      )
      expect(answer.structured.scan).toBe(scan)
    },
  )

  it("fails a scan whose plugin cannot be loaded, with what aburi scan says", async () => {
    await writeRepository(workspace, { languages: ["./absent-plugin.mjs"] })
    const client = await connected()
    const scanned = await call(client, "scan")

    expect(scanned.isError).toBe(true)
    expect(scanned.text).toMatch(
      /^aburi scan exited 3 without an answer: it wrote no aburi\.ir\.json\.\n/,
    )
    expect(scanned.text).toContain("absent-plugin.mjs")
  })

  it.each<[string, string, string, RegExp]>([
    [
      "exits 1 once its IR is written",
      `writeFileSync(join(output, "aburi.ir.json"), '{"components":[]}')
process.stderr.write("the pages could not be written\\n")
process.exitCode = 1`,
      "scan",
      /^aburi scan exited 1 without an answer\.\nthe pages could not be written\n$/,
    ],
    [
      "writes an IR that is cut short",
      `writeFileSync(join(output, "aburi.ir.json"), '{"components":[')`,
      "scan",
      /^aburi scan exited 0 without an answer: aburi\.ir\.json is not an IR: .*\.\n$/,
    ],
    [
      "writes no workspace.md",
      `writeFileSync(join(output, "aburi.ir.json"), '{"components":[]}')`,
      "workspace",
      /^aburi scan exited 0 without an answer: it wrote no workspace\.md\.\n$/,
    ],
  ])("fails a call whose scan %s, and gives that scan no id", async (_, writes, tool, expected) => {
    await writeRepository(workspace)
    await installWorkspaceCli(
      workspace,
      `import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
const output = process.argv[process.argv.indexOf("--output-dir") + 1]
mkdirSync(output, { recursive: true })
${writes}
`,
    )
    const client = await connected()
    const answer = await call(client, tool)

    expect(answer.isError).toBe(true)
    expect(answer.text).toMatch(expected)
    if (tool === "scan") {
      expect((await call(client, "workspace", { scan: "scan-1" })).text).toMatch(
        /^No scan is named "scan-1": this server has made none\./,
      )
      await installWorkspaceCli(
        workspace,
        `await import(${JSON.stringify(pathToFileURL(BUNDLED_BIN).href)})\n`,
      )
      const next = await call(client, "scan")
      const directory = server.open?.aburi.directory ?? ""
      expect(irOf(next)).toBe(join(directory, "scan-1", "aburi.ir.json"))
      expect((await readdir(directory)).sort()).toEqual([CACHE_DIRNAME, "scan-1"])
    }
  })
})
