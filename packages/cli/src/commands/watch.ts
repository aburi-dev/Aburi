import type { BigIntStats, Stats } from "node:fs"
import { dirname, resolve } from "node:path"
import { type ScanProgress, type WorkspaceFilter, workspaceFilter } from "@aburi/core"
import { buildDiff, DiffError } from "@aburi/diff"
import { projectDiffSummaryLine } from "@aburi/markdown-projection"
import { type FSWatcher, watch } from "chokidar"
import { CodeChangedError } from "../code-identity"
import { renamesByContent } from "../content-renames"
import { CliError, errorMessage } from "../errors"
import { canonicalPath, relativeTo, within } from "../fs-probe"
import { readGeneratorInfo } from "../generator-info"
import { createLogger, writeToStderr } from "../logger"
import { requireWorkerCount } from "../parser-concurrency"
import type { WarnFn } from "../warn"
import {
  ChangeBatches,
  changesIgnoreRules,
  DEFAULT_CHANGE_DELAY_MS,
  isWritten,
  readShape,
  relevantChanges,
  sameShape,
  type WorkspaceShape,
} from "../workspace-changes"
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
export const DEFAULT_WATCH_DELAY_MS: number = DEFAULT_CHANGE_DELAY_MS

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
    | "graph"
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
  let previous: ComparedScan | null = null
  try {
    watchers = await openWatchers(shape, changes)
    for (;;) {
      const scanned = await scanOnce()
      if (scanned === "stopped") return
      if (options.diff === true && scanned !== null) {
        previous = { ir: scanned.ir, contentHashes: scanned.contentHashes }
      }
      options.progress?.({ kind: "watching" })
      let changed: readonly string[] = []
      while (changed.length === 0) {
        const batch = await changes.next()
        if (batch === null) return
        changed = relevantChanges(batch, shape)
      }
      options.onChange?.(changed)
      const next = await readShape(cwd, root, options, shape)
      if (!sameShape(next, shape) || changesIgnoreRules(changed, shape)) {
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

  async function scanOnce(): Promise<ScannedWorkspace | null | "stopped"> {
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
    const { report, outputDir } = scanned
    if (previous === null) {
      options.onScan({ report, diff: null })
      return scanned
    }
    let diff: WatchedDiff
    try {
      diff = await writeChanges(previous, scanned, generator, options)
    } catch (error) {
      // Part of a report would be taken for this scan's; the write's error is the one to say.
      await removeDiffReport("watch", outputDir).catch(() => undefined)
      options.onScan({ report, diff: null })
      options.onScanFailed(error)
      return scanned
    }
    options.onScan({ report, diff })
    return scanned
  }
}

function scanOptionsOf(options: WatchOptions): ScanOptions {
  const { diff, signal, delayMs, warn, progress, onChange, onScan, onScanFailed, ...scan } = options
  return scan
}

/** What the next scan's changes are read against. */
type ComparedScan = Pick<ScannedWorkspace, "ir" | "contentHashes">

async function writeChanges(
  before: ComparedScan,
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
      baseIR: before.ir,
      headIR: after,
      base: { ref: "previous scan", irSchema: before.ir.$schema },
      head: { ref: "working tree", irSchema: after.$schema },
      generator,
      gitRenames: renamesByContent(before.contentHashes, scanned.contentHashes),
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

interface Watchers {
  close(): Promise<void>
}

async function openWatchers(shape: WorkspaceShape, changes: ChangeBatches): Promise<Watchers> {
  const filter = workspaceFilter({
    workspaceRoot: shape.root,
    ignore: shape.ignore,
    respectGitignore: shape.respectGitignore,
  })
  const configInRoot = shape.configFile === null ? null : relativeTo(shape.root, shape.configFile)
  // The root's watch reaches nothing outside the root, nor below a directory the walk leaves out.
  const configAlone =
    shape.configFile !== null && (configInRoot === null || filter.neverReaches(configInRoot))
  const opened = [await openRootWatcher(shape, filter, configAlone, changes)]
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
  shape: WorkspaceShape,
  filter: WorkspaceFilter,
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
        return inRoot !== "" && filter.neverReaches(inRoot) && !filter.isRuleFile(inRoot)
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
