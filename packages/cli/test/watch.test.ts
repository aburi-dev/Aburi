import { existsSync } from "node:fs"
import { mkdir, readFile, realpath } from "node:fs/promises"
import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { afterEach, describe, expect, it } from "vitest"
import {
  DIFF_MD_FILENAME,
  EXIT,
  IR_JSON_FILENAME,
  runWatch,
  type WatchedDiff,
  type WatchedScan,
  type WatchOptions,
} from "../src"
import { errorMessage } from "../src/errors"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { capturedLog, runCliIn } from "./run-cli"
import {
  defaultOutput,
  TYPESCRIPT,
  writeConfig,
  writeEarlierReports,
  writeFileAt,
  writeTypeScriptWorkspace,
} from "./workspace"

const workspace = useScratchWorkspace("watch")
const logged = capturedLog()

type Seen =
  | { kind: "change"; paths: readonly string[] }
  | { kind: "scan"; scanned: WatchedScan }
  | { kind: "failed"; message: string }

interface Watching {
  /** What the watch did up to the next time it waits for a change. */
  untilWatching(): Promise<Seen[]>
  stop(): Promise<void>
  /** Settles with what ended the watch, `null` for its signal. */
  ended: Promise<unknown>
}

const running: Watching[] = []

afterEach(async () => {
  for (const watching of running.splice(0)) await watching.stop()
})

function watchIn(cwd: string, options: Partial<WatchOptions> = {}): Watching {
  const controller = new AbortController()
  const seen: (Seen | "watching")[] = []
  let wake: (() => void) | null = null
  const record = (event: Seen | "watching"): void => {
    seen.push(event)
    wake?.()
  }
  const ended = runWatch({
    cwd,
    signal: controller.signal,
    delayMs: 50,
    log: logged.write,
    warn: () => {},
    progress: (progress) => {
      if (progress.kind === "watching") record("watching")
    },
    onChange: (paths) => record({ kind: "change", paths }),
    onScan: (scanned) => record({ kind: "scan", scanned }),
    onScanFailed: (error) => record({ kind: "failed", message: errorMessage(error) }),
    ...options,
  }).then(
    () => null,
    (error: unknown) => error,
  )
  let read = 0
  const next = async (): Promise<Seen | "watching"> => {
    const deadline = Date.now() + 20_000
    while (read >= seen.length) {
      let timer: NodeJS.Timeout | undefined
      const outcome = await Promise.race([
        ended.then((cause) => ({ cause })),
        new Promise<"woken" | "late">((done) => {
          wake = () => done("woken")
          timer = setTimeout(() => done("late"), Math.max(0, deadline - Date.now()))
        }),
      ])
      clearTimeout(timer)
      wake = null
      if (read < seen.length) break
      if (typeof outcome === "object") throw new Error(`the watch ended: ${String(outcome.cause)}`)
      if (outcome === "late") throw new Error("timed out waiting for the watch")
    }
    return seen[read++] as Seen | "watching"
  }
  const watching: Watching = {
    async untilWatching() {
      const events: Seen[] = []
      for (;;) {
        const event = await next()
        if (event === "watching") return events
        events.push(event)
      }
    },
    async stop() {
      controller.abort()
      await ended
    },
    ended,
  }
  running.push(watching)
  return watching
}

function scanned(report: Record<string, unknown>, diff: WatchedDiff | null = null): Seen {
  return { kind: "scan", scanned: { report: expect.objectContaining(report), diff } }
}

async function symbolNames(): Promise<string[]> {
  const ir = JSON.parse(
    await readFile(defaultOutput(workspace.root, IR_JSON_FILENAME), "utf8"),
  ) as IR
  return ir.symbols.map((symbol) => symbol.name).sort()
}

describe("aburi watch", () => {
  it.each([
    [["--no-md", "--no-json"], "--no-md and --no-json leave scan nothing to write"],
    [["--concurrency", "0"], "--concurrency must be a positive integer"],
  ])("refuses %j before it watches, exiting 2", async (flags, message) => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")

    const { code, stderr } = await runCliIn(workspace.root, ["watch", ...flags])

    expect(code).toBe(EXIT.INPUT_ERROR)
    expect(stderr).toContain(message)
  })

  it("scans at once, then again when a source changes, naming what changed", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")

    const watching = watchIn(workspace.root)

    expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 0, exitCode: 0 })])
    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/a.ts"] },
      scanned({ keptSymbols: 1, exitCode: 0 }),
    ])
    expect(await symbolNames()).toEqual(["a"])
  })

  it("starts no scan for a file the scan does not read, nor for what the scans write", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["legacy"] })
    await writeFileAt(workspace.root, ".gitignore", "tmp/\n")
    const watching = watchIn(workspace.root)
    await watching.untilWatching()

    for (const path of [
      "node_modules/lib/index.ts",
      "dist/a.ts",
      "tmp/a.ts",
      "legacy/a.ts",
      ".aburi/aburi.ir.json",
      ".aburi/components/fixture.md",
      ".aburi/cache/extraction/entry",
    ]) {
      await writeFileAt(workspace.root, path, "export const x = 1\n")
    }
    await mkdir(join(workspace.root, "src/empty"))
    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/b.ts"] },
      scanned({ keptSymbols: 1 }),
    ])
  })

  it("writes the changes since the scan before under diff, and removes a report an earlier run left", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeEarlierReports(workspace.root, [".aburi"])
    const watching = watchIn(workspace.root, { diff: true })

    expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 0 }, null)])
    expect(existsSync(defaultOutput(workspace.root, DIFF_MD_FILENAME))).toBe(false)
    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/a.ts"] },
      scanned(
        { keptSymbols: 1 },
        expect.objectContaining({
          summaryLine: "+1 -0 ~0 ↔0 ⤴0",
          diffMdPath: defaultOutput(workspace.root, DIFF_MD_FILENAME),
        }),
      ),
    ])
    expect(await readFile(defaultOutput(workspace.root, DIFF_MD_FILENAME), "utf8")).toContain("a")
  })

  it("says why a scan failed and goes on watching, as when the config stops loading and is fixed", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const watching = watchIn(workspace.root)
    await watching.untilWatching()

    await writeFileAt(workspace.root, "aburi.json", "{ not json")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["aburi.json"] },
      { kind: "failed", message: expect.stringContaining("Failed to load Aburi config") },
    ])
    await writeConfig(workspace.root, TYPESCRIPT)
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["aburi.json"] },
      scanned({ exitCode: 0 }),
    ])
  })

  it("follows the output directory the config moves to, starting no scan for what it writes there", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const watching = watchIn(workspace.root)
    await watching.untilWatching()

    await writeConfig(workspace.root, { ...TYPESCRIPT, output: { dir: "reports" } })
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["aburi.json"] },
      scanned({ irPath: join(workspace.root, "reports", IR_JSON_FILENAME) }),
    ])
    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/b.ts"] },
      scanned({ keptSymbols: 1 }),
    ])
  })

  it("scans again when a config outside the workspace root changes", async () => {
    const app = join(workspace.root, "app")
    await writeTypeScriptWorkspace(app, "watch-fixture")
    await writeConfig(workspace.root, TYPESCRIPT, "shared/aburi.json")
    const watching = watchIn(app, { configPath: "../shared/aburi.json" })
    await watching.untilWatching()

    await writeConfig(
      workspace.root,
      { ...TYPESCRIPT, ignore: ["src/quiet.ts"] },
      "shared/aburi.json",
    )

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: [await realpath(join(workspace.root, "shared/aburi.json"))] },
      scanned({ totalFiles: 0 }),
    ])
  })

  it("ends when the code that extracts changes on disk, as a running process cannot load it again", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const plugin = pluginModuleSource(EFFECTS_MANIFEST, "  classify: () => null,")
    await writeFileAt(workspace.root, "plugins/effects.mjs", plugin)
    await writeConfig(workspace.root, { ...TYPESCRIPT, effects: ["./plugins/effects.mjs"] })
    const watching = watchIn(workspace.root)
    expect(await watching.untilWatching()).toEqual([scanned({ exitCode: 0 })])

    await writeFileAt(workspace.root, "plugins/effects.mjs", `${plugin}// edited\n`)

    expect(errorMessage(await watching.ended)).toMatch(
      /^The code that extracts the files changed since aburi watch loaded it: .+ Start aburi watch again to scan with it\.$/,
    )
  })

  it("ends at once when its signal aborts, before or after the first scan", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")

    const early = watchIn(workspace.root)
    await early.stop()
    const late = watchIn(workspace.root)
    await late.untilWatching()
    await late.stop()

    expect([await early.ended, await late.ended]).toEqual([null, null])
  })
})
