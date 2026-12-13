import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { afterEach, describe, expect, it, vi } from "vitest"
import { EXIT } from "../src"
import { pathExists } from "../src/fs-probe"
import { runCliIn } from "./run-cli"
import { defaultOutput, writeTypeScriptWorkspace } from "./workspace"

// Windows grants listing by ACLs no mode bit shows, and no test can make an I/O error: both are
// failures `opendir` reports, injected here on every OS.
const refusals = vi.hoisted(() => new Map<string, string>())

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  const { errnoError } = await import("@aburi/test-support")
  return {
    ...actual,
    opendirSync: (path: string, ...rest: [fsOptions?: import("node:fs").OpenDirOptions]) => {
      const code = refusals.get(resolve(path))
      if (code !== undefined) throw errnoError(code, "opendir", path)
      return actual.opendirSync(path, ...rest)
    },
  }
})

const workspace = useScratchWorkspace("cwd-faults")

afterEach(() => refusals.clear())

describe("aburi --cwd naming a directory opendir refuses", () => {
  it.each([
    ["EPERM", EXIT.INPUT_ERROR],
    ["EACCES", EXIT.INPUT_ERROR],
    ["EIO", EXIT.RUNTIME],
    ["EMFILE", EXIT.RUNTIME],
  ])("reads %s as exit %i, before anything is written", async (code, exit) => {
    await writeTypeScriptWorkspace(workspace.root, "caller")
    const target = resolve(workspace.root, "target")
    await mkdir(target)
    refusals.set(target, code)

    const run = await runCliIn(workspace.root, ["--cwd", target, "scan"])

    expect(run.code).toBe(exit)
    expect(run.stderr).toBe(`--cwd ${target} cannot be read (${code}).\n`)
    expect(await pathExists(defaultOutput(workspace.root))).toBe(false)
  })

  it("names the filesystem's own error under --log-level debug", async () => {
    await writeTypeScriptWorkspace(workspace.root, "caller")
    const target = resolve(workspace.root, "target")
    await mkdir(target)
    refusals.set(target, "EIO")

    const run = await runCliIn(workspace.root, ["--log-level", "debug", "--cwd", target, "scan"])

    expect(run.code).toBe(EXIT.RUNTIME)
    expect(run.stderr).toContain(`caused by: Error: EIO: injected, opendir '${target}'`)
  })
})
