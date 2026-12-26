import { readdir } from "node:fs/promises"
import type { Client } from "@modelcontextprotocol/client"
import { describe, expect, it } from "vitest"
import { SCANS_KEPT } from "../src/server"
import { call, useServer } from "./server"
import { installWorkspaceCli } from "./workspace"

const server = useServer()

// Writes what a scan answers from, at the cost of a Node start.
const INSTANT_CLI = `import { writeFileSync } from "node:fs"
import { join } from "node:path"
const output = process.argv[process.argv.indexOf("--output-dir") + 1]
writeFileSync(join(output, "aburi.ir.json"), '{"components":[]}')
writeFileSync(join(output, "workspace.md"), "# Workspace\\n")
`

const ids = (...numbers: number[]) => numbers.map((number) => `scan-${number}`)

const range = (from: number, to: number) =>
  ids(...Array.from({ length: to - from + 1 }, (_, index) => from + index))

/** The scans on the server's disk, oldest first. */
async function scansOnDisk(): Promise<string[]> {
  const names = await readdir(server.open?.aburi.directory ?? "")
  return names
    .filter((name) => name.startsWith("scan-"))
    .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)))
}

async function repeated(client: Client, tool: string, times: number): Promise<void> {
  for (let done = 0; done < times; done++) {
    const answer = await call(client, tool)
    expect(answer.isError, answer.text).toBe(false)
  }
}

describe("the scans the aburi MCP server keeps", () => {
  it("removes first the ones a question made for itself and no call has named since", async () => {
    await installWorkspaceCli(server.workspace, INSTANT_CLI)
    const client = await server.connected()

    await repeated(client, "scan", 1)
    await repeated(client, "workspace", SCANS_KEPT)

    const kept = [...ids(1), ...range(3, SCANS_KEPT + 1)]
    expect(await scansOnDisk()).toEqual(kept)

    const removed = await call(client, "workspace", { scan: "scan-2" })
    expect(removed.isError).toBe(true)
    expect(removed.text).toBe(
      `scan-2 was removed to save space: this server keeps ${SCANS_KEPT} scans. Scan again, or name one it holds: ${kept.join(", ")}.`,
    )

    expect((await call(client, "workspace", { scan: "scan-3" })).isError).toBe(false)
    expect((await call(client, "workspace")).structured.scan).toBe(`scan-${SCANS_KEPT + 2}`)
    expect(await scansOnDisk()).toEqual([...ids(1, 3), ...range(5, SCANS_KEPT + 2)])
  })

  it("removes the least recently used when a call asked for each", async () => {
    await installWorkspaceCli(server.workspace, INSTANT_CLI)
    const client = await server.connected()

    await repeated(client, "scan", SCANS_KEPT)
    expect((await call(client, "workspace", { scan: "scan-1" })).isError).toBe(false)
    await repeated(client, "scan", 1)

    expect(await scansOnDisk()).toEqual([...ids(1), ...range(3, SCANS_KEPT + 1)])
  })
})
