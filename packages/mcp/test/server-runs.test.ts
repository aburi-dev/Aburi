import { access, readFile } from "node:fs/promises"
import { join } from "node:path"
import { linkedWorktrees } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { call, useServer } from "./server"
import { hangingPlugin, installWorkspaceCli, writeRepository } from "./workspace"

const server = useServer()
const { workspace, connected, leftInServer, pidOnceLoaded } = server

describe("the aburi MCP server", () => {
  it("runs the calls it is sent at once one after the other", async () => {
    await writeRepository(workspace)
    await installWorkspaceCli(
      workspace,
      `import { appendFileSync } from "node:fs"
appendFileSync("runs.log", "start\\n")
await new Promise((resolve) => setTimeout(resolve, 300))
appendFileSync("runs.log", "end\\n")
process.exitCode = 1
`,
    )
    const client = await connected()
    await Promise.all([
      call(client, "diff", { refspec: "HEAD..HEAD" }),
      call(client, "diff", { refspec: "HEAD..HEAD" }),
    ])

    expect(await readFile(join(workspace.root, "runs.log"), "utf8")).toBe(
      "start\nend\nstart\nend\n",
    )
  })

  it("ends the run of a call the client cancels before it answers the next", async () => {
    await writeRepository(workspace, { languages: ["./hanging-plugin.mjs"] })
    await workspace.writeSource("hanging-plugin.mjs", hangingPlugin())
    const client = await connected()
    const cancel = new AbortController()
    const scanning = client.callTool({ name: "scan", arguments: {} }, { signal: cancel.signal })
    const pid = await pidOnceLoaded()
    cancel.abort()
    await expect(scanning).rejects.toThrow()
    const next = await call(client, "workspace", { scan: "scan-1" })

    expect(next.text).toMatch(/^No scan is named "scan-1": this server has made none\./)
    expect(() => process.kill(pid, 0)).toThrow()
  })

  it("removes the base worktree of a diff that was killed before it could", async () => {
    await writeRepository(workspace, { languages: ["./hanging-plugin.mjs"] })
    await workspace.writeSource("hanging-plugin.mjs", hangingPlugin({ deaf: true }))
    const client = await connected()
    const cancel = new AbortController()
    const diffing = client.callTool(
      { name: "diff", arguments: { refspec: "HEAD..HEAD" } },
      { signal: cancel.signal },
    )
    await pidOnceLoaded()
    await expect.poll(() => linkedWorktrees(workspace.root), { timeout: 20_000 }).toHaveLength(1)
    cancel.abort()
    await expect(diffing).rejects.toThrow()
    await call(client, "workspace", { scan: "scan-1" })

    expect(await linkedWorktrees(workspace.root)).toEqual([])
    expect(await leftInServer()).toEqual([])
    expect(server.open?.warned).toEqual([])
  })

  it("ends the runs still going when it closes, and removes every scan it made", async () => {
    await writeRepository(workspace)
    const client = await connected()
    await call(client, "scan")
    const directory = server.open?.aburi.directory ?? ""
    await access(join(directory, "scan-1", "aburi.ir.json"))
    await workspace.writeSource(
      "aburi.json",
      JSON.stringify({ languages: ["./hanging-plugin.mjs"] }),
    )
    await workspace.writeSource("hanging-plugin.mjs", hangingPlugin())
    const scanning = call(client, "scan")
    const pid = await pidOnceLoaded()
    await server.open?.aburi.close()

    expect(() => process.kill(pid, 0)).toThrow()
    await expect(access(directory)).rejects.toThrow()
    expect((await scanning).isError).toBe(true)
    await client.close()
    server.open = null
  })
})
