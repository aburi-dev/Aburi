import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { noLspAnswers } from "@aburi/core"
import { buildDiff, DiffError } from "@aburi/diff"
import { extractionCacheDir, resolveOutputDir } from "../artifact-paths"
import { changedSourceIn } from "../commands/changed-files"
import { classifyDiffError } from "../commands/diff"
import { type KeptBase, scanRevisions } from "../commands/diff-revisions"
import { reportScanIncidents } from "../commands/scan-incidents"
import { scanInThread } from "../commands/scan-thread"
import { loadPinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError, errorCode, errorMessage, withoutFullStop } from "../errors"
import { readGeneratorInfo } from "../generator-info"
import {
  assertNotShallow,
  assertNotSparse,
  assertRefResolvable,
  gitRepositoryAbove,
} from "../git/preflight"
import { defaultGitRunner, GitCommandError, type GitRunner } from "../git/runner"
import { readIR } from "../ir-io"
import type { LogWrite } from "../logger"
import { createOutputDir } from "../output-file"
import type { WarnFn } from "../warn"
import { ServedDocument } from "./document"

/** What one scan of the working tree gave the server. */
export interface ServedScan {
  readonly document: ServedDocument
  /** Why the scan compared nothing with the base; null when it did. */
  readonly uncompared: string | null
}

export interface WorkspaceScannerOptions {
  readonly cwd: string
  /** The revision the working tree is compared with. */
  readonly base: string
  readonly configPath?: string
  readonly concurrency?: number
  /**
   * `false` keeps no extraction cache, as `--no-cache` does for a scan, and neither a base scan nor
   * a language server's answers.
   */
  readonly cache: boolean
  /** Turns LSP enrichment on or off in every scan, over what the config says. */
  readonly lsp?: boolean
  readonly logLevel?: LogLevel
  readonly log: LogWrite
  readonly warn: WarnFn
}

export interface WorkspaceScanner {
  /** The revision the working tree is compared with, as the caller named it. */
  readonly base: string
  /** Rejects with the reason `signal` aborts with, once the scan's threads have stopped. */
  scan(signal?: AbortSignal): Promise<ServedScan>
  /** Removes the directory the scans write into. */
  close(): Promise<void>
}

const HEAD = "HEAD"

/**
 * Each scan is `aburi diff <base>..HEAD`, which reads the head from the working tree, where the
 * workspace has both commits to compare, and an `aburi scan` of the working tree where it has not.
 * Both read the config afresh and share the extraction cache under the configured output
 * directory, so only edited files are extracted again; the base's scan is kept while its commit,
 * the config and the code that extracts are unchanged, and a language server's answers about a file
 * are kept while everything they rest on reads the same. Every scan runs on worker threads it
 * starts, so the server's own thread never loads a plugin.
 */
export async function createWorkspaceScanner(
  options: WorkspaceScannerOptions,
): Promise<WorkspaceScanner> {
  const git = defaultGitRunner
  const scratch = await mkdtemp(join(tmpdir(), "aburi-serve-"))
  let kept: KeptBase | null = null
  let lspAnswers = noLspAnswers()
  const tuning = {
    ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
  }

  const scan = async (signal?: AbortSignal): Promise<ServedScan> => {
    const { cwd } = options
    const pinned = await pinConfig(cwd, options.configPath)
    const { config } = await loadPinnedConfig(pinned)
    const outputDir = resolveOutputDir(cwd, undefined, config.output?.dir)
    let cacheDirectory: string | null = null
    if (options.cache) {
      await createOutputDir("scan", outputDir, cwd)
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
          outputDir,
          baseConfig: undefined,
          scansOffThread: true,
          keptBase: kept,
          ...(options.lsp === undefined ? {} : { lsp: options.lsp }),
          ...(options.cache ? { lspAnswers } : {}),
          ...(signal === undefined ? {} : { signal }),
        },
      )
      kept = scanned.keptBase
      lspAnswers = scanned.lspAnswers ?? lspAnswers
      const generator = await readGeneratorInfo()
      try {
        const diff = buildDiff({
          baseIR: scanned.baseIR,
          headIR: scanned.headIR,
          base: { ref: options.base, irSchema: scanned.baseIR.$schema },
          head: { ref: HEAD, irSchema: scanned.headIR.$schema },
          generator,
          nameSignatureThreshold: config.diff?.nameSignatureThreshold ?? null,
          ...(scanned.gitRenames === null ? {} : { gitRenames: scanned.gitRenames }),
        })
        const changedSource = changedSourceIn(diff.symbols, scanned.changedFiles)
        return {
          document: new ServedDocument(scanned.headIR, diff, changedSource),
          uncompared: null,
        }
      } catch (error) {
        if (error instanceof DiffError) throw classifyDiffError(error)
        throw error
      }
    }
    kept = null
    const report = await scanInThread(
      {
        cwd,
        command: "scan",
        outputDir: scratch,
        format: "json",
        pinnedConfig: pinned,
        compact: true,
        cacheDirectory,
        ...(options.lsp === undefined ? {} : { lsp: options.lsp }),
        ...(options.cache ? { lspAnswers } : {}),
        ...tuning,
      },
      {
        name: "the working tree",
        log: options.log,
        warn: options.warn,
        mainThreadHint: null,
        ...(signal === undefined ? {} : { signal }),
      },
    )
    lspAnswers = report.lspAnswers ?? lspAnswers
    reportScanIncidents(report, options.warn, null, new Set())
    if (report.irPath === null) {
      throw new CliError("The scan of the working tree produced no IR file.", "runtime-error")
    }
    return { document: new ServedDocument(await readIR(report.irPath), null), uncompared }
  }

  return {
    base: options.base,
    scan,
    close: () => rm(scratch, { recursive: true, force: true }),
  }
}

/** Null where the working tree can be compared with `base`; otherwise why not. */
async function whyNotComparable(git: GitRunner, cwd: string, base: string): Promise<string | null> {
  try {
    await git.run(["rev-parse", "--verify", "--quiet", `${HEAD}^{commit}`], { cwd })
  } catch (error) {
    if (errorCode(error) === "ENOENT")
      return "git cannot be run: it is not installed, or not on PATH"
    // `--quiet` turns a HEAD that names no commit, and only that, into a silent exit 1.
    if (error instanceof GitCommandError && error.exitCode === 1) {
      return "the workspace has no git commit checked out"
    }
    if (!(await gitRepositoryAbove(cwd))) return "the workspace is not in a git repository"
    return `git cannot read the workspace's repository: ${gitSaid(error)}`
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

/** What git printed of a failure, on one line; the error's message where it printed nothing. */
function gitSaid(error: unknown): string {
  const said = error instanceof GitCommandError ? error.stderr.trim() : ""
  return withoutFullStop(
    said.length > 0 ? said.replace(/\s*\n\s*/g, " ") : errorMessage(error).trim(),
  )
}
