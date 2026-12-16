import type { BigIntStats, Stats } from "node:fs"
import { realpath } from "node:fs/promises"
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import type { LoadedConfig } from "@aburi/config"
import { type ScanProgress, workspaceFilter } from "@aburi/core"
import { buildDiff, DiffError } from "@aburi/diff"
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
import { loadPinnedConfig, type PinnedConfig, pinConfig } from "../config-load"
import { CliError, errorCode, errorMessage } from "../errors"
import { readGeneratorInfo } from "../generator-info"
import { createLogger, writeToStderr } from "../logger"
import { isStagingFileOf } from "../output-file"
import { requireWorkerCount } from "../parser-concurrency"
import { VOCAB_DISCOVERED_FILENAME } from "../vocab-discovered"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"
import {
  type BuiltDiff,
  classifyDiffError,
  removeDiffReport,
  reportFormat,
  type WrittenReport,
  writeDiffReport,
} from "./diff"
import { type ScannedWorkspace, type ScanOptions, scanWorkspace } from "./scan"
import type { ScanReport } from "./scan-report"

/** How long a batch of changes stays open after its first change: saves within it are one scan. */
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
  /**
   * The paths whose change starts the next scan: below the workspace root, POSIX and relative to
   * it; a config file outside it, by its absolute path.
   */
  onChange?: (paths: readonly string[]) => void
  onScan: (scanned: WatchedScan) => void
  onScanFailed: (error: unknown) => void
}

/**
 * Scans, then scans again whenever the config file, or a file below the workspace root that the
 * scan's walk does not pass over, changes, until `signal` aborts. Each scan is `aburi scan`'s, and
 * one that fails is handed to `onScanFailed` while the watch goes on.
 */
export async function runWatch(options: WatchOptions): Promise<void> {
  requireWorkerCount(options.concurrency)
  const cwd = options.cwd ?? process.cwd()
  const root = await canonicalPath(await resolveWorkspaceRoot(cwd))
  const generator = await readGeneratorInfo()
  let shape = await readShape(cwd, root, options, null)
  if (options.diff === true) await removeDiffReport("watch", shape.outputDir)
  const changes = new ChangeBatches(options.delayMs ?? DEFAULT_WATCH_DELAY_MS, options.signal)
  let watchers: Watchers | null = null
  let previous: IR | null = null
  try {
    watchers = await openWatchers(shape, changes)
    for (;;) {
      const scanned = await scanOnce()
      if (scanned === "stopped") return
      if (options.diff === true && scanned !== null) previous = scanned
      options.progress?.({ kind: "watching" })
      let changed: readonly string[] = []
      while (changed.length === 0) {
        const batch = await changes.next()
        if (batch === null) return
        changed = await relevantChanges(batch, shape)
      }
      options.onChange?.(changed)
      const next = await readShape(cwd, root, options, shape)
      if (!sameShape(next, shape)) {
        // Ready before the scan reads, as the first watchers are; the replaced ones watch meanwhile.
        const replaced = watchers
        watchers = await openWatchers(next, changes)
        shape = next
        await replaced.close()
      }
    }
  } finally {
    changes.dispose()
    await watchers?.close()
  }

  async function scanOnce(): Promise<IR | null | "stopped"> {
    let scanned: ScannedWorkspace
    try {
      scanned = await scanWorkspace({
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
    } catch (error) {
      if (options.signal?.aborted === true) return "stopped"
      if (error instanceof CodeChangedError) throw error
      options.onScanFailed(error)
      return null
    }
    const { report, ir, outputDir } = scanned
    if (previous === null) {
      options.onScan({ report, diff: null })
      return ir
    }
    let diff: WatchedDiff
    try {
      diff = await writeChanges(previous, scanned, generator, options)
    } catch (error) {
      // Part of a report would be taken for this scan's; the write's error is the one to say.
      await removeDiffReport("watch", outputDir).catch(() => undefined)
      options.onScan({ report, diff: null })
      options.onScanFailed(error)
      return ir
    }
    options.onScan({ report, diff })
    return ir
  }
}

function scanOptionsOf(options: WatchOptions): ScanOptions {
  const { diff, signal, delayMs, warn, progress, onChange, onScan, onScanFailed, ...scan } = options
  return scan
}

async function writeChanges(
  before: IR,
  scanned: ScannedWorkspace,
  generator: { name: string; version: string },
  options: WatchOptions,
): Promise<WatchedDiff> {
  const { ir: after, outputDir, config } = scanned
  // An earlier report holds what this one may leave out: the file another format writes, the
  // uncapped Markdown, a report in the directory the config has just moved the output to.
  await removeDiffReport("watch", outputDir)
  let diff: BuiltDiff
  try {
    diff = buildDiff({
      baseIR: before,
      headIR: after,
      base: { ref: "previous scan", irSchema: before.$schema },
      head: { ref: "working tree", irSchema: after.$schema },
      generator,
      nameSignatureThreshold: config.diff?.nameSignatureThreshold ?? null,
      ...(options.logLevel === "debug"
        ? { logger: createLogger({ minimum: "debug", write: options.log ?? writeToStderr }) }
        : {}),
    })
  } catch (error) {
    if (error instanceof DiffError) throw classifyDiffError(error)
    throw error
  }
  const written = await writeDiffReport(
    "watch",
    diff,
    outputDir,
    {
      format: reportFormat(options.format, config.output?.format),
      compact: options.compact ?? config.output?.compact ?? false,
    },
    { head: after, emoji: config.output?.emoji ?? true },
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
  /** The config file the scans read, wherever it lies; null where there is none. */
  configFile: string | null
}

/**
 * A config that does not load leaves the rest as `before` had it, or as no config would, and its
 * file watched: the next change may be the fix.
 */
async function readShape(
  cwd: string,
  root: string,
  options: WatchOptions,
  before: WatchShape | null,
): Promise<WatchShape> {
  let pinned: PinnedConfig
  try {
    pinned = await pinConfig(cwd, options.configPath)
  } catch {
    return before ?? (await defaultShape(cwd, root, options))
  }
  const configFile = pinned.kind === "file" ? await canonicalPath(pinned.path) : null
  let loaded: LoadedConfig
  try {
    loaded = await loadPinnedConfig(pinned)
  } catch {
    return { ...(before ?? (await defaultShape(cwd, root, options))), configFile }
  }
  const { config } = loaded
  const outputDir = resolveOutputDir(cwd, options.outputDir, config.output?.dir)
  return {
    root,
    outputDir,
    written: await writtenPaths(cwd, outputDir, options.cacheDirectory),
    ignore: [...(config.ignore ?? []), ...(options.ignore ?? [])],
    respectGitignore: options.respectGitignore ?? config.respectGitignore ?? true,
    configFile,
  }
}

async function defaultShape(cwd: string, root: string, options: WatchOptions): Promise<WatchShape> {
  const outputDir = resolveOutputDir(cwd, options.outputDir)
  return {
    root,
    outputDir,
    written: await writtenPaths(cwd, outputDir, options.cacheDirectory),
    ignore: [...(options.ignore ?? [])],
    respectGitignore: options.respectGitignore ?? true,
    configFile:
      options.configPath === undefined
        ? null
        : await canonicalPath(resolve(cwd, options.configPath)),
  }
}

async function writtenPaths(
  cwd: string,
  outputDir: string,
  cacheDirectory: string | null | undefined,
): Promise<string[]> {
  const directory = await canonicalPath(outputDir)
  const names = [
    IR_JSON_FILENAME,
    WORKSPACE_MD_FILENAME,
    COMPONENTS_DIRNAME,
    VOCAB_DISCOVERED_FILENAME,
    DIFF_JSON_FILENAME,
    DIFF_MD_FILENAME,
    DIFF_FULL_MD_FILENAME,
  ]
  if (cacheDirectory === undefined) names.push(CACHE_DIRNAME)
  // The scans write a .gitignore into the default directory alone.
  if (directory === (await canonicalPath(resolveOutputDir(cwd, undefined))))
    names.push(".gitignore")
  const written = names.map((name) => join(directory, name))
  if (typeof cacheDirectory === "string") written.push(await canonicalPath(resolve(cacheDirectory)))
  return written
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
  const passesOver = workspaceFilter({
    workspaceRoot: shape.root,
    ignore: shape.ignore,
    respectGitignore: false,
  }).passesOver
  const configInRoot = shape.configFile === null ? null : relativeTo(shape.root, shape.configFile)
  // The root's watch reaches nothing outside the root, nor below a directory the walk passes over.
  const configAlone =
    shape.configFile !== null && (configInRoot === null || passesOver(configInRoot))
  const opened = [await openRootWatcher(shape, passesOver, configAlone, changes)]
  try {
    if (configAlone && shape.configFile !== null) {
      opened.push(await openConfigWatcher(shape.configFile, changes))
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

async function openRootWatcher(
  shape: WatchShape,
  passesOver: (path: string) => boolean,
  configAlone: boolean,
  changes: ChangeBatches,
): Promise<FSWatcher> {
  return ready(
    watch(shape.root, {
      ...WATCH_OPTIONS,
      ignored: nativeMatcher((path) => {
        if (path === shape.configFile) return configAlone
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
 * The config file's directory, read alone: a per-directory watch is the one every platform
 * delivers a lone file's edits through.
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
  // Every watcher is ready before the next scan reads, so what it sees until then, that scan reads.
  ignoreInitial: false,
  alwaysStat: true,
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
  // A platform watcher also reports events that change a file's metadata alone, and on macOS the
  // files written just before the watch began.
  const seen = new Map<string, string>()
  let started = false
  watcher.on("all", (event, path, stats) => {
    // A directory's files report themselves, and a directory with none changes nothing a scan reads.
    if (event === "addDir" || event === "unlinkDir" || !reads(path)) return
    const identity = stats === undefined ? undefined : fileIdentity(stats)
    const before = seen.get(path)
    if (identity === undefined) seen.delete(path)
    else seen.set(path, identity)
    if (started && (identity === undefined || identity !== before)) changes.add(path)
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
  await new Promise<void>((done) =>
    watcher.once("ready", () => {
      started = true
      done()
    }),
  )
  return watcher
}

/** Windows hands a watcher its first sight of a file as bigint stats, and later events as numbers. */
function fileIdentity(stats: Stats | BigIntStats): string {
  if (!("mtimeNs" in stats)) return `${stats.size}:${stats.mtimeMs}:${stats.ino}`
  // Node's own formula for the number form, so that both forms of one file agree.
  const mtimeMs =
    Number(stats.mtimeNs / 1_000_000_000n) * 1e3 + Number(stats.mtimeNs % 1_000_000_000n) / 1e6
  return `${Number(stats.size)}:${mtimeMs}:${Number(stats.ino)}`
}

/**
 * The changed paths the walk does not pass over, POSIX and relative to the root, and the config
 * file wherever it lies: relative to the root below it, absolute outside it.
 */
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
    if (path === shape.configFile) {
      relevant.add(relativeTo(shape.root, path) ?? path)
      continue
    }
    // Written where the config moved the output after the watch last read it.
    if (isWritten(shape, path)) continue
    const inRoot = relativeTo(shape.root, path)
    // Outside the root, the config file of a watcher the shape has since replaced.
    if (inRoot === null) continue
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
