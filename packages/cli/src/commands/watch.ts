import { realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { type ScanProgress, workspaceFilter } from "@aburi/core"
import { buildDiff } from "@aburi/diff"
import { projectDiffSummaryLine } from "@aburi/markdown-projection"
import type { IR } from "@aburi/types"
import { type FSWatcher, watch } from "chokidar"
import {
  CACHE_DIRNAME,
  COMPONENTS_DIRNAME,
  DIFF_FULL_MD_FILENAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  IR_JSON_FILENAME,
  resolveOutputDir,
  WORKSPACE_MD_FILENAME,
} from "../artifact-paths"
import { CodeChangedError } from "../code-identity"
import { loadPinnedConfig, pinConfig } from "../config-load"
import { CliError, errorCode, errorMessage } from "../errors"
import { readGeneratorInfo } from "../generator-info"
import { isStagingFileOf } from "../output-file"
import { requireWorkerCount } from "../parser-concurrency"
import { VOCAB_DISCOVERED_FILENAME } from "../vocab-discovered"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"
import { removeDiffReport, type WrittenReport, writeDiffReport } from "./diff"
import type { ScanOptions } from "./scan"
import { scanWorkspace } from "./scan"
import type { ScanReport } from "./scan-report"

/** How long a batch of changes stays open after its first change, so a burst is one scan. */
export const DEFAULT_WATCH_DELAY_MS = 200

export type WatchProgress =
  | { readonly kind: "scan"; readonly progress: ScanProgress }
  | { readonly kind: "watching" }

export interface WatchedScan {
  report: ScanReport
  /** The changes since the scan before it, under `diff`; null for the first scan. */
  diff: WatchedDiff | null
}

export interface WatchedDiff extends WrittenReport {
  summaryLine: string
}

export interface WatchOptions
  extends Pick<
    ScanOptions,
    | "cwd"
    | "configPath"
    | "outputDir"
    | "format"
    | "ignore"
    | "respectGitignore"
    | "compact"
    | "suppressTimestamp"
    | "strict"
    | "lsp"
    | "concurrency"
    | "cacheDirectory"
    | "logLevel"
    | "log"
  > {
  /** Write the changes since the scan before into the report `aburi diff` writes. */
  diff?: boolean
  /** Stops the watch: the scan in progress is abandoned and the watcher closed. */
  signal?: AbortSignal
  delayMs?: number
  warn: WarnFn
  progress?: (progress: WatchProgress) => void
  /** The paths whose change starts the next scan: POSIX and relative to the workspace root. */
  onChange?: (paths: readonly string[]) => void
  onScan: (scanned: WatchedScan) => void
  onScanFailed: (error: unknown) => void
}

/**
 * Scans, then scans again whenever a file the scan reads changes, until `signal` aborts. Each scan
 * is `aburi scan`'s, and one that fails is handed to `onScanFailed` while the watch goes on.
 */
export async function runWatch(options: WatchOptions): Promise<void> {
  requireWorkerCount(options.concurrency)
  const cwd = options.cwd ?? process.cwd()
  const root = await canonicalPath(await resolveWorkspaceRoot(cwd))
  const changes = new ChangeBatches(options.delayMs ?? DEFAULT_WATCH_DELAY_MS, options.signal)
  let shape = (await readShape(cwd, root, options)) ?? (await defaultShape(cwd, root, options))
  let watchers = await openWatchers(shape, changes)
  const generator = await readGeneratorInfo()
  let previous: IR | null = null
  try {
    if (options.diff === true) await removeDiffReport("watch", shape.outputDir)
    for (;;) {
      const scanned = await scanOnce()
      if (scanned === "stopped") return
      if (options.diff === true && scanned !== null) previous = scanned
      const next = (await readShape(cwd, root, options)) ?? shape
      if (!sameShape(next, shape)) {
        const replaced = watchers
        watchers = await openWatchers(next, changes)
        shape = next
        await replaced.close()
      }
      options.progress?.({ kind: "watching" })
      let changed: readonly string[] = []
      while (changed.length === 0) {
        const batch = await changes.next()
        if (batch === null) return
        changed = await relevantChanges(batch, shape)
      }
      options.onChange?.(changed)
    }
  } finally {
    changes.dispose()
    await watchers.close()
  }

  async function scanOnce(): Promise<IR | null | "stopped"> {
    try {
      const { report, ir, outputDir } = await scanWorkspace({
        ...scanOptionsOf(options),
        cwd,
        command: "watch",
        refuseChangedCode: true,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
        ...(options.progress === undefined
          ? {}
          : { progress: (progress) => options.progress?.({ kind: "scan", progress }) }),
        incidents: { warn: options.warn },
      })
      const diff =
        previous === null ? null : await writeChanges(previous, ir, outputDir, generator, options)
      options.onScan({ report, diff })
      return ir
    } catch (error) {
      if (options.signal?.aborted === true) return "stopped"
      if (error instanceof CodeChangedError) throw error
      options.onScanFailed(error)
      return null
    }
  }
}

function scanOptionsOf(options: WatchOptions): ScanOptions {
  const { diff, signal, delayMs, warn, progress, onChange, onScan, onScanFailed, ...scan } = options
  return scan
}

async function writeChanges(
  before: IR,
  after: IR,
  outputDir: string,
  generator: { name: string; version: string },
  options: WatchOptions,
): Promise<WatchedDiff> {
  const diff = buildDiff({
    baseIR: before,
    headIR: after,
    base: { ref: "previous scan", irSchema: before.$schema },
    head: { ref: "working tree", irSchema: after.$schema },
    generator,
  })
  const written = await writeDiffReport(
    "watch",
    diff,
    outputDir,
    {
      ...(options.format === undefined ? {} : { format: options.format }),
      ...(options.compact === undefined ? {} : { compact: options.compact }),
    },
    { head: after },
    options.warn,
  )
  return { ...written, summaryLine: projectDiffSummaryLine(diff) }
}

/** What the watcher covers, read from the config the next scan reads. */
interface WatchShape {
  root: string
  outputDir: string
  /** The paths the scans write: their changes start no scan. */
  written: readonly string[]
  ignore: readonly string[]
  respectGitignore: boolean
  /** The config file, when it lies outside the workspace root. */
  configOutside: string | null
}

/** Null when no config loads, in which case the scan says why. */
async function readShape(
  cwd: string,
  root: string,
  options: WatchOptions,
): Promise<WatchShape | null> {
  try {
    const pinned = await pinConfig(cwd, options.configPath)
    const { config } = await loadPinnedConfig(pinned)
    const configFile = pinned.kind === "file" ? await canonicalPath(pinned.path) : null
    const outputDir = resolveOutputDir(cwd, options.outputDir, config.output?.dir)
    return {
      root,
      outputDir,
      written: await writtenPaths(cwd, outputDir),
      ignore: [...(config.ignore ?? []), ...(options.ignore ?? [])],
      respectGitignore: options.respectGitignore ?? config.respectGitignore ?? true,
      configOutside: configFile === null || within(root, configFile) ? null : configFile,
    }
  } catch {
    return null
  }
}

async function defaultShape(cwd: string, root: string, options: WatchOptions): Promise<WatchShape> {
  const outputDir = resolveOutputDir(cwd, options.outputDir)
  return {
    root,
    outputDir,
    written: await writtenPaths(cwd, outputDir),
    ignore: [...(options.ignore ?? [])],
    respectGitignore: options.respectGitignore ?? true,
    configOutside:
      options.configPath === undefined
        ? null
        : await canonicalPath(resolve(cwd, options.configPath)),
  }
}

async function writtenPaths(cwd: string, outputDir: string): Promise<string[]> {
  const directory = await canonicalPath(outputDir)
  const names = [
    IR_JSON_FILENAME,
    WORKSPACE_MD_FILENAME,
    COMPONENTS_DIRNAME,
    CACHE_DIRNAME,
    VOCAB_DISCOVERED_FILENAME,
    DIFF_JSON_FILENAME,
    DIFF_MD_FILENAME,
    DIFF_FULL_MD_FILENAME,
  ]
  // The scans write a .gitignore into the default directory alone.
  if (directory === (await canonicalPath(resolveOutputDir(cwd, undefined))))
    names.push(".gitignore")
  return names.map((name) => join(directory, name))
}

function isWritten(shape: WatchShape, path: string): boolean {
  return shape.written.some((written) => within(written, path) || isStagingFileOf(written, path))
}

function sameShape(a: WatchShape, b: WatchShape): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

interface Watchers {
  close(): Promise<void>
}

async function openWatchers(shape: WatchShape, changes: ChangeBatches): Promise<Watchers> {
  const opened = [await openRootWatcher(shape, changes)]
  try {
    if (shape.configOutside !== null) {
      opened.push(await openConfigWatcher(shape.configOutside, changes))
    }
  } catch (error) {
    await Promise.all(opened.map((watcher) => watcher.close()))
    throw error
  }
  return {
    close: async () => {
      await Promise.all(opened.map((watcher) => watcher.close()))
    },
  }
}

async function openRootWatcher(shape: WatchShape, changes: ChangeBatches): Promise<FSWatcher> {
  const passesOver = workspaceFilter({
    workspaceRoot: shape.root,
    ignore: shape.ignore,
    respectGitignore: false,
  }).passesOver
  return ready(
    watch(shape.root, {
      ...WATCH_OPTIONS,
      ignored: nativeMatcher((path) => {
        if (isWritten(shape, path)) return true
        const inRoot = relativeTo(shape.root, path)
        // Above the root: watched for what lies below alone.
        if (inRoot === null) return !within(path, shape.root)
        return inRoot !== "" && passesOver(inRoot)
      }),
    }),
    shape.root,
    changes,
    (path) => relativeTo(shape.root, path) !== null,
  )
}

/**
 * The config file's directory, read alone: a file outside the root is no recursive root's, and a
 * per-directory watch is the one every platform delivers a lone file's edits through.
 */
async function openConfigWatcher(configFile: string, changes: ChangeBatches): Promise<FSWatcher> {
  const directory = dirname(configFile)
  return ready(
    watch(directory, {
      ...WATCH_OPTIONS,
      depth: 0,
      ignored: nativeMatcher((path) => path !== directory && path !== configFile),
    }),
    directory,
    changes,
    (path) => path === configFile,
  )
}

/**
 * chokidar hands a matcher the path with forward slashes, on Windows too, while it emits the path
 * as the platform writes it.
 */
function nativeMatcher(ignores: (path: string) => boolean): (path: string) => boolean {
  return (path) => ignores(resolve(path))
}

const WATCH_OPTIONS = {
  ignoreInitial: true,
  // The walk reads a link as itself, and nothing behind it.
  followSymlinks: false,
  // A directory the scan may not read fails the scan, which says so.
  ignorePermissionErrors: true,
} as const

async function ready(
  watcher: FSWatcher,
  watched: string,
  changes: ChangeBatches,
  reads: (path: string) => boolean,
): Promise<FSWatcher> {
  // A directory's files report themselves, and a directory with none changes nothing a scan reads.
  watcher.on("all", (event, path) => {
    if (event === "addDir" || event === "unlinkDir") return
    if (reads(path)) changes.add(path)
  })
  watcher.on("error", (error) => {
    changes.fail(
      new CliError(
        `aburi watch could not watch ${watched}: ${errorMessage(error)}`,
        "runtime-error",
        {
          cause: error,
        },
      ),
    )
  })
  await new Promise<void>((done) => watcher.once("ready", done))
  return watcher
}

/** The changed paths a scan reads, workspace paths POSIX and relative to the root. */
async function relevantChanges(
  paths: readonly string[],
  shape: WatchShape,
): Promise<readonly string[]> {
  // Opened afresh, so that it reads a .gitignore as it stands now.
  const filter = workspaceFilter({
    workspaceRoot: shape.root,
    ignore: shape.ignore,
    respectGitignore: shape.respectGitignore,
  })
  const relevant = new Set<string>()
  for (const path of paths) {
    // Written before the watcher learnt where the scans write, as when the output directory moved.
    if (isWritten(shape, path)) continue
    const inRoot = relativeTo(shape.root, path)
    if (inRoot === null) {
      relevant.add(path)
      continue
    }
    // An unreadable .gitignore fails the scan, which says so.
    const excluded = await filter.excludes(inRoot).catch(() => false)
    if (!excluded) relevant.add(inRoot)
  }
  return relevant.size === 0 ? [] : [...relevant].sort()
}

/**
 * The changed paths, handed out a batch at a time: a batch closes `delayMs` after its first change,
 * and one that arrives while the caller is busy waits for its next ask.
 */
class ChangeBatches {
  readonly #delayMs: number
  readonly #pending = new Set<string>()
  #opened: number | null = null
  #failure: Error | null = null
  #wake: (() => void) | null = null
  #stopped = false
  readonly #signal: AbortSignal | undefined
  readonly #onAbort = (): void => {
    this.#stopped = true
    this.#wake?.()
  }

  constructor(delayMs: number, signal: AbortSignal | undefined) {
    this.#delayMs = delayMs
    this.#signal = signal
    if (signal?.aborted === true) this.#stopped = true
    signal?.addEventListener("abort", this.#onAbort, { once: true })
  }

  dispose(): void {
    this.#signal?.removeEventListener("abort", this.#onAbort)
  }

  add(path: string): void {
    this.#pending.add(path)
    this.#opened ??= Date.now()
    this.#wake?.()
  }

  fail(error: Error): void {
    this.#failure ??= error
    this.#wake?.()
  }

  /** The next batch, or null once the watch is stopped. */
  async next(): Promise<string[] | null> {
    for (;;) {
      if (this.#failure !== null) throw this.#failure
      if (this.#stopped) return null
      if (this.#opened !== null) {
        const remaining = this.#opened + this.#delayMs - Date.now()
        if (remaining <= 0) {
          const batch = [...this.#pending]
          this.#pending.clear()
          this.#opened = null
          return batch
        }
        await this.#sleep(remaining)
      } else {
        await this.#sleep(null)
      }
    }
  }

  #sleep(ms: number | null): Promise<void> {
    return new Promise((done) => {
      let timer: NodeJS.Timeout | null = null
      const wake = (): void => {
        if (timer !== null) clearTimeout(timer)
        this.#wake = null
        done()
      }
      if (ms !== null) timer = setTimeout(wake, ms)
      this.#wake = wake
    })
  }
}

/** The path below `root`, POSIX; "" for the root itself, null outside it. */
function relativeTo(root: string, path: string): string | null {
  const rel = relative(root, path)
  if (rel === "") return ""
  // Another drive is an absolute path to `relative`.
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return rel.split(sep).join("/")
}

function within(directory: string, path: string): boolean {
  return path === directory || path.startsWith(`${directory}${sep}`)
}

/** The path with every link resolved, as far as it exists: the watcher reports such paths. */
async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    const parent = dirname(path)
    if (parent === path || errorCode(error) !== "ENOENT") return resolve(path)
    return join(await canonicalPath(parent), basename(path))
  }
}
