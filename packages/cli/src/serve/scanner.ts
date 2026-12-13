import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { buildDiff, DiffError } from "@aburi/diff"
import { extractionCacheDir, resolveOutputDir } from "../artifact-paths"
import { classifyDiffError } from "../commands/diff"
import { scanRevisions } from "../commands/diff-revisions"
import { reportScanIncidents } from "../commands/scan-incidents"
import { scanInThread } from "../commands/scan-thread"
import { loadPinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorCode, errorMessage, withoutFullStop } from "../errors"
import { readGeneratorInfo } from "../generator-info"
import { assertNotShallow, assertNotSparse, assertRefResolvable } from "../git/preflight"
import { defaultGitRunner, type GitRunner } from "../git/runner"
import { readIR } from "../ir-io"
import type { LogWrite } from "../logger"
import { createOutputDir } from "../output-file"
import type { WarnFn } from "../warn"
import { ServedDocument } from "./document"

/** What one scan of the working tree gave the server. */
export interface ServedScan {
  readonly document: ServedDocument
  /** Why the scan compared nothing with HEAD; null when it did. */
  readonly uncompared: string | null
}

export interface WorkspaceScannerOptions {
  readonly cwd: string
  /** The revision the working tree is compared with. */
  readonly base: string
  readonly configPath?: string
  readonly concurrency?: number
  /** `false` keeps no extraction cache, as `--no-cache` does for a scan. */
  readonly cache: boolean
  readonly logLevel?: LogLevel
  readonly log: LogWrite
  readonly warn: WarnFn
}

export interface WorkspaceScanner {
  /** The revision the working tree is compared with, as the caller named it. */
  readonly base: string
  scan(): Promise<ServedScan>
  /** The directory the last scan kept its extraction cache under; null before one, or with none. */
  outputDirectory(): string | null
  /** Removes the directory the scans write into. */
  close(): Promise<void>
}

const HEAD = "HEAD"

/**
 * Each scan is `aburi diff <base>..HEAD`, which reads the head from the working tree, where the
 * workspace has both commits to compare, and an `aburi scan` of the working tree where it has not.
 * Both read the config afresh and share the extraction cache under the configured output
 * directory, so only edited files are extracted again. Every scan runs on worker threads it
 * starts, so the server's own thread never loads a plugin.
 */
export async function createWorkspaceScanner(
  options: WorkspaceScannerOptions,
): Promise<WorkspaceScanner> {
  const git = defaultGitRunner
  const scratch = await mkdtemp(join(tmpdir(), "aburi-serve-"))
  let outputDirectory: string | null = null
  const tuning = {
    ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
  }

  const scan = async (): Promise<ServedScan> => {
    const { cwd } = options
    const pinned = await pinConfig(cwd, options.configPath)
    let cacheDirectory: string | null = null
    if (options.cache) {
      const outputDir = resolveOutputDir(
        cwd,
        undefined,
        (await loadPinnedConfig(pinned)).config.output?.dir,
      )
      await createOutputDir("scan", outputDir, cwd)
      outputDirectory = outputDir
      cacheDirectory = extractionCacheDir(outputDir)
    }
    const uncompared = await whyNotComparable(git, cwd, options.base)
    if (uncompared === null) {
      const scanned = await scanRevisions(
        { base: options.base, head: HEAD },
        {
          cwd,
          git,
          logLevel: options.logLevel,
          pinConfigOnce: async () => pinned,
          warn: options.warn,
          log: options.log,
          progress: undefined,
          parallelScans: undefined,
          concurrency: options.concurrency,
          cacheDirectory,
          baseConfig: undefined,
          scansOffThread: true,
        },
      )
      const generator = await readGeneratorInfo()
      try {
        const diff = buildDiff({
          baseIR: scanned.baseIR,
          headIR: scanned.headIR,
          base: { ref: options.base, irSchema: scanned.baseIR.$schema },
          head: { ref: HEAD, irSchema: scanned.headIR.$schema },
          generator,
          ...(scanned.gitRenames === null ? {} : { gitRenames: scanned.gitRenames }),
        })
        return { document: new ServedDocument(scanned.headIR, diff), uncompared: null }
      } catch (error) {
        if (error instanceof DiffError) throw classifyDiffError(error)
        throw error
      }
    }
    const report = await scanInThread(
      {
        cwd,
        command: "scan",
        outputDir: scratch,
        format: "json",
        pinnedConfig: pinned,
        compact: true,
        cacheDirectory,
        ...tuning,
      },
      { name: "the working tree", log: options.log, warn: options.warn, mainThreadHint: null },
    )
    reportScanIncidents(report, options.warn, null, new Set())
    if (report.irPath === null) {
      throw new CliError("The scan of the working tree produced no IR file.", "runtime-error")
    }
    return { document: new ServedDocument(await readIR(report.irPath), null), uncompared }
  }

  return {
    base: options.base,
    scan,
    outputDirectory: () => outputDirectory,
    close: () => rm(scratch, { recursive: true, force: true }),
  }
}

/** Null where the working tree can be compared with `base`; otherwise why not. */
async function whyNotComparable(git: GitRunner, cwd: string, base: string): Promise<string | null> {
  try {
    await git.run(["rev-parse", "--verify", `${HEAD}^{commit}`], { cwd })
  } catch (error) {
    return errorCode(error) === "ENOENT"
      ? "git cannot be run: it is not installed, or not on PATH"
      : "the workspace has no git commit checked out"
  }
  try {
    await assertRefResolvable(git, cwd, base, "base")
    await assertNotShallow(git, cwd)
    await assertNotSparse(git, cwd)
  } catch (error) {
    return withoutFullStop(errorMessage(error))
  }
  return null
}
