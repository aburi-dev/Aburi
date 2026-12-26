import { join, posix, resolve } from "node:path"
import type { LoadedConfig } from "@aburi/config"
import { CoreError, type WorkspaceFilter, workspaceFilter } from "@aburi/core"
import {
  CACHE_DIRNAME,
  COMPONENTS_DIRNAME,
  DIFF_FULL_MD_FILENAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  GRAPH_DIRNAME,
  IR_JSON_FILENAME,
  resolveOutputDir,
  WORKSPACE_MD_FILENAME,
} from "./artifact-paths"
import { graphViewOwnerAsRead } from "./commands/graph"
import type { ScanOptions } from "./commands/scan"
import { loadPinnedConfig, type PinnedConfig, pinConfig } from "./config-load"
import { canonicalPath, relativeTo, within } from "./fs-probe"
import { isStagingPathOf } from "./output-file"
import { VOCAB_DISCOVERED_FILENAME } from "./vocab-discovered"

/** How long a batch of changes stays open after its first change: saves within it are one scan. */
export const DEFAULT_CHANGE_DELAY_MS = 200

/** What a caller sets that decides which changes start a scan. */
export type ShapeOptions = Pick<
  ScanOptions,
  "configPath" | "outputDir" | "cacheDirectory" | "ignore" | "respectGitignore"
>

/** Which changes start a scan, read from the config the next scan reads. */
export interface WorkspaceShape {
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
export async function readShape(
  cwd: string,
  root: string,
  options: ShapeOptions,
  before: WorkspaceShape | null,
): Promise<WorkspaceShape> {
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

async function defaultShape(
  cwd: string,
  root: string,
  options: ShapeOptions,
): Promise<WorkspaceShape> {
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
  // A `graph/` that holds something else is the workspace's own, and its changes count.
  if ((await graphViewOwnerAsRead(outputDir)) !== "other") names.push(GRAPH_DIRNAME)
  // The scans write a .gitignore into the default directory alone.
  if (directory === (await canonicalPath(resolveOutputDir(cwd, undefined))))
    names.push(".gitignore")
  const written = names.map((name) => join(directory, name))
  if (typeof cacheDirectory === "string") written.push(await canonicalPath(resolve(cacheDirectory)))
  return written
}

export function isWritten(shape: WorkspaceShape, path: string): boolean {
  return shape.written.some((written) => within(written, path) || isStagingPathOf(written, path))
}

export function sameShape(a: WorkspaceShape, b: WorkspaceShape): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/**
 * The changed paths the walk does not pass over, POSIX and relative to the root, and the config
 * file wherever it lies: relative to the root below it, absolute outside it.
 */
export function relevantChanges(
  paths: readonly string[],
  shape: WorkspaceShape,
): readonly string[] {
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
    // A rule file counts though its own rules exclude it, as an allowlist's often do.
    if (filter.isRuleFile(inRoot) || !excluded(filter, inRoot)) relevant.add(inRoot)
  }
  return relevant.size === 0 ? [] : [...relevant].sort()
}

function excluded(filter: WorkspaceFilter, path: string): boolean {
  try {
    return filter.excludes(path)
  } catch (error) {
    if (!(error instanceof CoreError)) throw error
    // The scan names the unusable .gitignore, where it comes to ask about a file the rules govern.
    return false
  }
}

/** Whether the paths, as {@link relevantChanges} gives them, move what `.gitignore` excludes. */
export function changesIgnoreRules(paths: readonly string[], shape: WorkspaceShape): boolean {
  return shape.respectGitignore && paths.some((path) => posix.basename(path) === ".gitignore")
}

/**
 * The changed paths, handed out a batch at a time: a batch closes `delayMs` after its first change,
 * and one that arrives while the caller is busy waits for its next ask.
 */
export class ChangeBatches {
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
