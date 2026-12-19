import { readdir, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { CACHE_DIRNAME } from "@aburi/cli"
import { describe, expect, it, onTestFinished, vi } from "vitest"
import { call, takenFromCache, useServer } from "./server"
import { writeRepository } from "./workspace"

// A filesystem that refuses links is not one a test can mount.
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof import("node:fs/promises")>()
  return { ...actual, symlink: vi.fn(actual.symlink) }
})

const server = useServer()
const { workspace, connected, leftInServer } = server

describe("the aburi MCP server", () => {
  it("shares one extraction cache among its runs, so a run takes each file an earlier one extracted", async () => {
    await writeRepository(workspace)
    const client = await connected({ ABURI_LOG_LEVEL: "debug" })

    const first = await call(client, "scan")
    const second = await call(client, "scan")
    const diffed = await call(client, "diff", { refspec: "HEAD..HEAD" })
    const third = await call(client, "scan")
    const files = takenFromCache(first)[0]?.[1] ?? 0

    expect(files).toBeGreaterThan(0)
    expect(takenFromCache(first)).toEqual([[0, files]])
    expect(takenFromCache(second)).toEqual([[files, files]])
    expect(takenFromCache(diffed)).toEqual([
      [files, files],
      [files, files],
    ])
    expect(takenFromCache(third)).toEqual([[files, files]])
    expect(await leftInServer()).toEqual([])
  })

  it("makes the shared cache again for the runs after it was removed", async () => {
    await writeRepository(workspace)
    const client = await connected({ ABURI_LOG_LEVEL: "debug" })

    const first = await call(client, "scan")
    await rm(join(server.open?.aburi.directory ?? "", CACHE_DIRNAME), { recursive: true })
    const second = await call(client, "scan")
    const third = await call(client, "scan")
    const files = takenFromCache(first)[0]?.[1] ?? 0

    expect(files).toBeGreaterThan(0)
    expect(takenFromCache(second)).toEqual([[0, files]])
    expect(takenFromCache(third)).toEqual([[files, files]])
    expect(server.open?.warned).toEqual([])
  })

  it("keeps a cache in each run's own directory when the link to the shared one fails, and says so once", async () => {
    const refusal = Object.assign(new Error("EPERM: operation not permitted, symlink"), {
      code: "EPERM",
    })
    vi.mocked(symlink).mockRejectedValue(refusal)
    onTestFinished(() => {
      vi.mocked(symlink).mockReset()
    })
    await writeRepository(workspace)
    const client = await connected({ ABURI_LOG_LEVEL: "debug" })

    const first = await call(client, "scan")
    const second = await call(client, "scan")
    const directory = server.open?.aburi.directory ?? ""
    const files = takenFromCache(first)[0]?.[1] ?? 0

    expect(files).toBeGreaterThan(0)
    expect(takenFromCache(second)).toEqual([[0, files]])
    expect(await readdir(join(directory, "scan-2", CACHE_DIRNAME))).not.toEqual([])
    expect(server.open?.warned).toEqual([
      `runs keep an extraction cache of their own: could not link ${join(directory, "scan-1", CACHE_DIRNAME)} to ${join(directory, CACHE_DIRNAME)}: ${refusal.message}`,
    ])
  })
})
