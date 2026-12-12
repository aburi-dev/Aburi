import { type ChildProcess, spawn } from "node:child_process"
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { CLI_BIN, useBuiltBin } from "./bin"

let root = ""
let child: { readonly process: ChildProcess; readonly exited: Promise<unknown> } | null = null

afterEach(async () => {
  if (child !== null) {
    child.process.kill("SIGKILL")
    // Windows refuses to remove a directory a live process still works in.
    await child.exited
  }
  child = null
  if (root !== "") await rm(root, { recursive: true, force: true })
  root = ""
})

async function until(condition: () => boolean, what: () => string): Promise<void> {
  const deadline = Date.now() + 30_000
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what()}`)
    await new Promise((done) => setTimeout(done, 20))
  }
}

describe("aburi watch", () => {
  useBuiltBin()

  it("prints each scan's census, says on stderr what changed, and ends on a signal", async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), "aburi-watch-")))
    await mkdir(join(root, "src"))
    await writeFile(join(root, "package.json"), '{"name":"demo","private":true}\n')
    await writeFile(join(root, "aburi.json"), '{"languages":["lang-typescript"]}\n')
    await writeFile(join(root, "src/a.ts"), "export function a(): number { return 1 }\n")
    const running = spawn(process.execPath, [CLI_BIN, "watch", "--quiet"], {
      cwd: root,
      env: { ...process.env, CI: "true" },
      stdio: ["ignore", "pipe", "pipe"],
    })
    const read = { stdout: "", stderr: "" }
    for (const name of ["stdout", "stderr"] as const) {
      running[name].setEncoding("utf8")
      running[name].on("data", (chunk: string) => {
        read[name] += chunk
      })
    }
    const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((done) =>
      running.on("exit", (code, signal) => done({ code, signal })),
    )
    child = { process: running, exited }
    const lines = () => read.stdout.split("\n").filter((line) => line !== "")
    const waiting = (count: number) => () =>
      `${count} stdout lines; stdout so far:\n${read.stdout}\nstderr so far:\n${read.stderr}`

    await until(() => lines().length >= 2, waiting(2))
    await writeFile(join(root, "src/b.ts"), "export function b(): number { return 2 }\n")
    await until(() => lines().length >= 4, waiting(4))

    expect(lines()).toEqual([
      "1 kept · 0 dropped · 1 files",
      expect.stringMatching(/^calls /),
      "2 kept · 0 dropped · 2 files",
      expect.stringMatching(/^calls /),
    ])
    expect(read.stderr).toBe("↻ 1 file(s) changed: src/b.ts\n")
    if (process.platform !== "win32") {
      running.kill("SIGINT")
      expect(await exited).toEqual({ code: null, signal: "SIGINT" })
    }
  }, 60_000)
})
