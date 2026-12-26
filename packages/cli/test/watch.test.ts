import { existsSync, writeFileSync } from "node:fs"
import { chmod, mkdir, readFile, realpath, rename, rm, utimes } from "node:fs/promises"
import { join, resolve } from "node:path"
import { GRAPH_INDEX_DATA, GRAPH_INDEX_HTML, graphDocumentOf } from "@aburi/graph-view"
import { initRepository, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { afterEach, describe, expect, it } from "vitest"
import {
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  EXIT,
  GRAPH_DIRNAME,
  IR_JSON_FILENAME,
  runCli,
  runWatch,
  type WatchedDiff,
  type WatchedScan,
  type WatchOptions,
  WORKSPACE_MD_FILENAME,
} from "../src"
import { errorMessage } from "../src/errors"
import { EFFECTS_MANIFEST, pluginModuleSource } from "./plugin-fakes"
import { capturedLog, MemStream, runCliIn } from "./run-cli"
import {
  defaultOutput,
  TYPESCRIPT,
  writeConfig,
  writeEarlierReports,
  writeFileAt,
  writePackageJson,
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

const running: { stop(): Promise<void> }[] = []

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
  const { progress, ...rest } = options
  const ended = runWatch({
    cwd,
    signal: controller.signal,
    delayMs: 50,
    log: logged.write,
    warn: () => {},
    onChange: (paths) => record({ kind: "change", paths }),
    onScan: (scanned) => record({ kind: "scan", scanned }),
    onScanFailed: (error) => record({ kind: "failed", message: errorMessage(error) }),
    ...rest,
    progress: (event) => {
      progress?.(event)
      if (event.kind === "watching") record("watching")
    },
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

interface CliWatching {
  readonly stdout: MemStream
  readonly stderr: MemStream
  /** Waits until stdout holds `count` lines. */
  untilLines(count: number): Promise<string[]>
  stop(): Promise<void>
  ended: Promise<number>
}

/** `aburi watch` run through the CLI in this process, as the bin runs it. */
function cliWatchIn(cwd: string, argv: readonly string[]): CliWatching {
  const controller = new AbortController()
  const stdout = new MemStream()
  const stderr = new MemStream()
  const ended = runCli({
    argv: ["watch", ...argv],
    cwd,
    stdout,
    stderr,
    env: {},
    signal: controller.signal,
  })
  const lines = (): string[] => stdout.text().split("\n").slice(0, -1)
  const watching: CliWatching = {
    stdout,
    stderr,
    async untilLines(count) {
      const deadline = Date.now() + 20_000
      while (lines().length < count) {
        const exited = await Promise.race([ended, new Promise((done) => setTimeout(done, 20))])
        if (typeof exited === "number" || Date.now() > deadline) {
          throw new Error(
            `${count} stdout lines did not come; stdout:\n${stdout.text()}\nstderr:\n${stderr.text()}`,
          )
        }
      }
      return lines()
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
    await writeFileAt(workspace.root, "src/c.ts", "export function c(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/c.ts"] },
      scanned({ keptSymbols: 2 }),
    ])
  })

  it("starts no scan for an event that changes a file's access time or mode alone", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    // Watched alone, from its own directory, as a config in a directory the walk passes over is.
    await writeConfig(workspace.root, TYPESCRIPT, "dist/aburi.json")
    // Below a millisecond, where Windows gives the first sight of a file in other stats than later events.
    const modified = Math.floor(Date.now() / 1000) - 60 + 0.1234567
    const untouched = ["dist/aburi.json", "src/quiet.ts"].map((path) => join(workspace.root, path))
    for (const path of untouched) await utimes(path, modified, modified)
    const watching = watchIn(workspace.root, { configPath: "dist/aburi.json", delayMs: 500 })
    await watching.untilWatching()
    const edited = join(workspace.root, "src/a.ts")
    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")
    await utimes(edited, modified, modified)
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/a.ts"] },
      scanned({ keptSymbols: 1 }),
    ])

    for (const path of [...untouched, edited]) await utimes(path, modified - 60, modified)
    await chmod(edited, 0o600)
    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/b.ts"] },
      scanned({ keptSymbols: 2 }),
    ])
  })

  it("scans for an edit that keeps a file's length, naming that file alone", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")
    const watching = watchIn(workspace.root)
    expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 1 })])

    await writeFileAt(workspace.root, "src/a.ts", "export function b(): number { return 1 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/a.ts"] },
      scanned({ keptSymbols: 1 }),
    ])
    expect(await symbolNames()).toEqual(["b"])
  })

  it("starts no scan for what the scans write where no .gitignore passes over it, the extraction cache it is told of included", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const cacheDirectory = join(workspace.root, "kept-extractions")
    const watching = watchIn(workspace.root, { respectGitignore: false, cacheDirectory })
    await watching.untilWatching()

    for (const path of [
      ".aburi/aburi.ir.json",
      ".aburi/workspace.md",
      ".aburi/components/fixture.md",
      ".aburi/.gitignore",
      "kept-extractions/entry",
    ]) {
      await writeFileAt(workspace.root, path, "export const x = 1\n")
    }
    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/b.ts"] },
      scanned({ keptSymbols: 1 }),
    ])
    await writeFileAt(workspace.root, "src/c.ts", "export function c(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/c.ts"] },
      scanned({ keptSymbols: 2 }),
    ])
  })

  it("scans once for the changes one batch holds, naming each, and once for a source removed", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const watching = watchIn(workspace.root, { delayMs: 500 })
    await watching.untilWatching()

    const names = ["g", "f", "e", "d", "c", "b", "a"]
    await Promise.all(
      names.map((name) =>
        writeFileAt(
          workspace.root,
          `src/${name}.ts`,
          `export function ${name}(): number { return 1 }\n`,
        ),
      ),
    )
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: names.map((name) => `src/${name}.ts`).sort() },
      scanned({ keptSymbols: 7 }),
    ])
    await rm(join(workspace.root, "src/g.ts"))
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/g.ts"] },
      scanned({ keptSymbols: 6 }),
    ])
  })

  it("starts exactly one more scan for a change made while a scan runs", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    let scanning = false
    let editedDuringScan = false
    const watching = watchIn(workspace.root, {
      progress: (event) => {
        if (event.kind !== "scan" || !scanning || editedDuringScan) return
        editedDuringScan = true
        writeFileSync(
          join(workspace.root, "src/c.ts"),
          "export function c(): number { return 1 }\n",
        )
      },
    })
    await watching.untilWatching()

    scanning = true
    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/b.ts"] },
      expect.objectContaining({ kind: "scan" }),
    ])
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/c.ts"] },
      scanned({ keptSymbols: 2 }),
    ])
    await writeFileAt(workspace.root, "src/d.ts", "export function d(): number { return 1 }\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/d.ts"] },
      scanned({ keptSymbols: 3 }),
    ])
  })

  it("reads a .gitignore edited while it watches, as the scan it starts does", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeFileAt(workspace.root, "src/gen.ts", "export function gen(): number { return 1 }\n")
    const watching = watchIn(workspace.root)
    expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 1 })])

    await writeFileAt(workspace.root, ".gitignore", "src/gen.ts\n")
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: [".gitignore"] },
      scanned({ keptSymbols: 0 }),
    ])
    await writeFileAt(workspace.root, "src/gen.ts", "export function gen(): number { return 2 }\n")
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

  it("reports a file moved between two scans as moved under diff, though no name or logic says so", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeFileAt(workspace.root, "src/a.ts", "export function run(x: number) { return x }\n")
    const watching = watchIn(workspace.root, { diff: true })
    await watching.untilWatching()

    await rename(resolve(workspace.root, "src/a.ts"), resolve(workspace.root, "src/b.ts"))

    expect(await watching.untilWatching()).toEqual([
      // The watcher may say that src/a.ts is gone a moment after this batch closes.
      { kind: "change", paths: expect.arrayContaining(["src/b.ts"]) },
      scanned({ keptSymbols: 1 }, expect.objectContaining({ summaryLine: "+0 -0 ~0 ↔1 ⤴0" })),
    ])
  })

  it("reports a scan whose changes it cannot write, then why, leaving no part of their report", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const watching = watchIn(workspace.root, { diff: true })
    await watching.untilWatching()
    await mkdir(defaultOutput(workspace.root, DIFF_MD_FILENAME))

    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["src/a.ts"] },
      scanned({ keptSymbols: 1 }, null),
      {
        kind: "failed",
        message: expect.stringContaining(
          `could not remove the diff Markdown at ${defaultOutput(workspace.root, DIFF_MD_FILENAME)}`,
        ),
      },
    ])
    expect(existsSync(defaultOutput(workspace.root, DIFF_JSON_FILENAME))).toBe(false)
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

  interface Uncovering {
    file: string
    covering: string
    uncovering: string
    source?: string
    ignore?: string[]
  }

  it.each<[string, Uncovering]>([
    [
      "a config",
      {
        file: "aburi.json",
        covering: JSON.stringify({ ...TYPESCRIPT, ignore: ["legacy"] }),
        uncovering: JSON.stringify(TYPESCRIPT),
      },
    ],
    ["a .gitignore", { file: ".gitignore", covering: "legacy/\n", uncovering: "" }],
    [
      "a .gitignore below the root",
      {
        file: "src/.gitignore",
        covering: "legacy/\n",
        uncovering: "",
        source: "src/legacy/a.ts",
      },
    ],
    [
      "a .gitignore that excludes itself",
      {
        file: ".gitignore",
        covering: "*\n!*.ts\n!src/\n",
        uncovering: "*\n!*.ts\n!src/\n!legacy/\n",
      },
    ],
    [
      "a .gitignore the config's ignore names",
      { file: ".gitignore", covering: "legacy/\n", uncovering: "", ignore: ["**/.*"] },
    ],
  ])(
    "watches what an edit of %s uncovers before the scan that edit starts reads it",
    async (_, { file, covering, uncovering, source = "legacy/a.ts", ignore }) => {
      await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
      if (ignore !== undefined) await writeConfig(workspace.root, { ...TYPESCRIPT, ignore })
      await writeFileAt(workspace.root, file, covering)
      await writeFileAt(workspace.root, source, "export function a(): number { return 1 }\n")
      let uncovered = false
      let editedDuringScan = false
      const watching = watchIn(workspace.root, {
        progress: (event) => {
          if (event.kind !== "scan" || !uncovered || editedDuringScan) return
          editedDuringScan = true
          writeFileSync(join(workspace.root, source), "export function b(): number { return 22 }\n")
        },
      })
      expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 0 })])

      uncovered = true
      await writeFileAt(workspace.root, file, uncovering)
      expect(await watching.untilWatching()).toEqual([
        { kind: "change", paths: [file] },
        expect.objectContaining({ kind: "scan" }),
      ])
      expect(await watching.untilWatching()).toEqual([
        { kind: "change", paths: [source] },
        scanned({ keptSymbols: 1 }),
      ])
      expect(await symbolNames()).toEqual(["b"])
    },
  )

  it("watches below a directory a .gitignore names where the scans do not respect it", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeFileAt(workspace.root, ".gitignore", "legacy/\n")
    await writeFileAt(workspace.root, "legacy/a.ts", "export function a(): number { return 1 }\n")
    const watching = watchIn(workspace.root, { respectGitignore: false })
    expect(await watching.untilWatching()).toEqual([scanned({ keptSymbols: 1 })])

    await writeFileAt(workspace.root, "legacy/a.ts", "export function b(): number { return 22 }\n")

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["legacy/a.ts"] },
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

  it.each<[string, string, Readonly<Record<string, string>>]>([
    ["a .gitignore names", "aburi.local.json", { ".gitignore": "aburi.local.json\n" }],
    ["lies in a directory the walk passes over", "dist/aburi.json", {}],
    [
      "lies below a directory a .gitignore excludes",
      "local/config/aburi.json",
      { ".gitignore": "local/\n" },
    ],
  ])("scans again when a config inside the root that %s changes", async (_, config, files) => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    await writeConfig(workspace.root, TYPESCRIPT, config)
    for (const [path, content] of Object.entries(files)) {
      await writeFileAt(workspace.root, path, content)
    }
    const watching = watchIn(workspace.root, { configPath: config })
    await watching.untilWatching()

    await writeConfig(workspace.root, { ...TYPESCRIPT, ignore: ["src/quiet.ts"] }, config)

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: [config] },
      scanned({ totalFiles: 0 }),
    ])
  })

  it("watches a config above the root that does not load at the start, so that its fix starts a scan", async () => {
    const app = join(workspace.root, "app")
    await initRepository(app)
    await writePackageJson(app, { name: "app", private: true })
    await writeFileAt(app, "src/a.ts", "export function a(): number { return 1 }\n")
    await writeFileAt(workspace.root, "aburi.json", "{ not json")
    const watching = watchIn(app)
    expect(await watching.untilWatching()).toEqual([
      { kind: "failed", message: expect.stringContaining("Failed to load Aburi config") },
    ])

    await writeConfig(workspace.root, TYPESCRIPT)

    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: [await realpath(join(workspace.root, "aburi.json"))] },
      scanned({ keptSymbols: 1 }),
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

  it("ends when a plugin it loaded changes in the batch that adds another to the config", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const plugin = pluginModuleSource(EFFECTS_MANIFEST, "  classify: () => null,")
    const other = pluginModuleSource(
      {
        ...EFFECTS_MANIFEST,
        name: "effects-other",
        provides: { ...EFFECTS_MANIFEST.provides, derivedByPrefixes: ["effects-plugin:other"] },
      },
      "  classify: () => null,",
    )
    await writeFileAt(workspace.root, "plugins/a.mjs", plugin)
    await writeFileAt(workspace.root, "plugins/b.mjs", other)
    await writeConfig(workspace.root, { ...TYPESCRIPT, effects: ["./plugins/a.mjs"] })
    const watching = watchIn(workspace.root, { delayMs: 500 })
    expect(await watching.untilWatching()).toEqual([scanned({ exitCode: 0 })])

    await writeFileAt(workspace.root, "plugins/a.mjs", `${plugin}// edited\n`)
    await writeConfig(workspace.root, {
      ...TYPESCRIPT,
      effects: ["./plugins/a.mjs", "./plugins/b.mjs"],
    })

    await expect(watching.untilWatching()).rejects.toThrow(
      /^the watch ended: CodeChangedError: The code that extracts the files changed since aburi watch loaded it: /,
    )
  })

  it("says that a scan did not run while a plugin it loaded cannot be read, and goes on watching", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const plugin = pluginModuleSource(EFFECTS_MANIFEST, "  classify: () => null,")
    await writeFileAt(workspace.root, "plugins/effects.mjs", plugin)
    await writeConfig(workspace.root, { ...TYPESCRIPT, effects: ["./plugins/effects.mjs"] })
    const watching = watchIn(workspace.root, { cacheDirectory: null })
    await watching.untilWatching()

    await rm(join(workspace.root, "plugins/effects.mjs"))
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["plugins/effects.mjs"] },
      {
        kind: "failed",
        message: expect.stringMatching(
          /^The code that extracts the files could not be read to tell whether it changed since aburi watch loaded it \(.+\), so this scan did not run\. The next change scans again\.$/,
        ),
      },
    ])
    await writeFileAt(workspace.root, "plugins/effects.mjs", plugin)
    expect(await watching.untilWatching()).toEqual([
      { kind: "change", paths: ["plugins/effects.mjs"] },
      scanned({ exitCode: 0 }),
    ])
  })

  it("prints the glyph line and the path of diff.md under --diff, and names five paths of a batch and how many more", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const watching = cliWatchIn(workspace.root, ["--diff"])
    await watching.untilLines(4)

    const names = ["a", "b", "c", "d", "e", "f", "g"]
    await Promise.all(
      names.map((name) =>
        writeFileAt(
          workspace.root,
          `src/${name}.ts`,
          `export function ${name}(): number { return 1 }\n`,
        ),
      ),
    )

    expect((await watching.untilLines(10)).slice(4)).toEqual([
      "7 kept · 0 dropped · 8 files",
      expect.stringMatching(/^calls /),
      "+7 -0 ~0 ↔0 ⤴0",
      `→ ${defaultOutput(workspace.root, IR_JSON_FILENAME)}`,
      `→ ${defaultOutput(workspace.root, WORKSPACE_MD_FILENAME)}`,
      `→ ${defaultOutput(workspace.root, DIFF_MD_FILENAME)}`,
    ])
    expect(watching.stderr.text()).toBe(
      "↻ 7 file(s) changed: src/a.ts, src/b.ts, src/c.ts, src/d.ts, src/e.ts and 2 more\n",
    )
    await watching.stop()
    expect(await watching.ended).toBe(EXIT.SUCCESS)
  })

  it.each<[string, readonly string[], Readonly<Record<string, unknown>>]>([
    ["--format json", ["--diff", "--format", "json"], {}],
    ['the config\'s output.format "json"', ["--diff"], { output: { format: "json" } }],
  ])(
    "writes diff.json alone under --diff and %s, printing the glyph line and no path for it",
    async (_, argv, output) => {
      await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
      await writeConfig(workspace.root, { ...TYPESCRIPT, ...output })
      const watching = cliWatchIn(workspace.root, argv)
      await watching.untilLines(3)

      await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")

      expect((await watching.untilLines(7)).slice(3)).toEqual([
        "1 kept · 0 dropped · 2 files",
        expect.stringMatching(/^calls /),
        "+1 -0 ~0 ↔0 ⤴0",
        `→ ${defaultOutput(workspace.root, IR_JSON_FILENAME)}`,
      ])
      expect(existsSync(defaultOutput(workspace.root, DIFF_JSON_FILENAME))).toBe(true)
      expect(existsSync(defaultOutput(workspace.root, DIFF_MD_FILENAME))).toBe(false)
    },
  )

  it("writes the graph view anew with each scan under --graph, and starts no scan for it", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const page = defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_HTML)
    const symbolIds = async () =>
      graphDocumentOf(
        await readFile(defaultOutput(workspace.root, GRAPH_DIRNAME, GRAPH_INDEX_DATA), "utf8"),
      )
    const watching = cliWatchIn(workspace.root, ["--graph"])
    expect(await watching.untilLines(5)).toContain(`→ ${page}`)

    await writeFileAt(workspace.root, "src/a.ts", "export function a(): number { return 1 }\n")
    expect((await watching.untilLines(10)).slice(5)).toContain(`→ ${page}`)
    expect(await symbolIds()).toMatchObject({ ids: ["ts:src/a.ts#a"] })

    await writeFileAt(workspace.root, "src/b.ts", "export function b(): number { return 1 }\n")
    await watching.untilLines(15)
    expect(watching.stderr.text()).toBe(
      "↻ 1 file(s) changed: src/a.ts\n↻ 1 file(s) changed: src/b.ts\n",
    )
  })

  it("exits 1 when the code that extracts changes on disk", async () => {
    await writeTypeScriptWorkspace(workspace.root, "watch-fixture")
    const plugin = pluginModuleSource(EFFECTS_MANIFEST, "  classify: () => null,")
    await writeFileAt(workspace.root, "plugins/effects.mjs", plugin)
    await writeConfig(workspace.root, { ...TYPESCRIPT, effects: ["./plugins/effects.mjs"] })
    const watching = cliWatchIn(workspace.root, [])
    await watching.untilLines(4)

    await writeFileAt(workspace.root, "plugins/effects.mjs", `${plugin}// edited\n`)

    expect(await watching.ended).toBe(EXIT.RUNTIME)
    expect(watching.stderr.text()).toContain(
      "The code that extracts the files changed since aburi watch loaded it",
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
