import { pathToFileURL } from "node:url"
import type {
  Symbol as IRSymbol,
  LanguageId,
  Logger,
  LspServerConfig,
  SymbolId,
} from "@aburi/types"
import type { ThisBindingSites } from "../call-site"
import { groupBy } from "../collections"
import { compareBy } from "../order"
import { fileExtension } from "../scan/route"
import {
  errorMessage,
  failureReason,
  isLostServer,
  isLspFailure,
  type LostServer,
  type LspClient,
  type LspFailure,
} from "./client"
import { applyColumns, columnsOf, type SourceColumns } from "./document-symbols"
import type { ReadFile, ReceiverHint } from "./enrich"
import type { FallbackState } from "./fallback"
import {
  applyHover,
  buildHoverJobs,
  type HoverJob,
  type HoverReading,
  readHover,
  requestJobHover,
} from "./hover-jobs"
import { askInJobOrder } from "./job-order"
import type { FileAnswers } from "./kept-answers"
import { requestDocumentSymbols } from "./requests"
import { stderrNote } from "./startup"
import type { LspStatsBuilder } from "./stats"

/** A file of the language, with what the pass asks about it. */
export interface LanguageFile {
  readonly path: string
  readonly read: ReadFile
  readonly symbols: readonly IRSymbol[]
  readonly jobs: readonly HoverJob[]
}

/** What the answers are read into. */
export interface EnrichmentTarget {
  readonly workingById: Map<SymbolId, IRSymbol>
  readonly receiverHints: Map<string, ReceiverHint>
  readonly stats: LspStatsBuilder
}

export interface LanguageFilesInput {
  language: LanguageId
  serverConfig: LspServerConfig
  client: LspClient
  files: readonly LanguageFile[]
  target: EnrichmentTarget
  workspaceRoot: string
  /** Told once of each file whose every request was answered. */
  fileAnswered: (file: LanguageFile, answers: Omit<FileAnswers, "key">) => void
  /** Given `language` once its server answers a request. */
  answered: Set<LanguageId>
  fallback: FallbackState
  warnings: string[]
  logger: Logger
  now: () => number
  signal?: AbortSignal
}

/** The files of `symbols` that were read, in path order. */
export function languageFiles(
  symbols: readonly IRSymbol[],
  fileContents: ReadonlyMap<string, ReadFile>,
  thisBindings: ThisBindingSites,
): LanguageFile[] {
  const files: LanguageFile[] = []
  for (const [path, own] of groupBy(symbols, (symbol) => symbol.source.file)) {
    const read = fileContents.get(path)
    if (read === undefined) continue
    files.push({ path, read, symbols: own, jobs: buildHoverJobs(own, read.content, thisBindings) })
  }
  return files.sort(compareBy((file) => file.path))
}

export async function enrichLanguageFiles(input: LanguageFilesInput): Promise<void> {
  const { client, fallback, logger, target } = input
  const { stats } = target
  const requestTimeout = input.serverConfig.requestTimeoutMs ?? 500
  const fileBudget = input.serverConfig.fileBudgetMs ?? 2000
  const concurrency = input.serverConfig.concurrency ?? 8
  const lspLanguageId = lspLanguageIds(input.language, input.warnings)

  for (const file of input.files) {
    input.signal?.throwIfAborted()
    const { path, read } = file
    const uri = pathToFileURL(joinRoot(input.workspaceRoot, read.fsPath)).toString()
    const fileStart = input.now()
    let failing = false
    let fileFellBack = false
    let toldFailure = false
    let lost: LostServer | null = null
    let columns: (SourceColumns | null)[] | null = null
    const hovers = new Map<HoverJob, HoverReading | null>()
    const outOfBudget = (): boolean => input.now() - fileStart > fileBudget
    const settle = <T>(result: T | LspFailure): result is T => {
      const failure = isLspFailure(result) ? result : null
      if (failure?.kind === "timeout") stats.requestsTimedOut += 1
      else if (failure !== null) stats.requestsFailed += 1
      else input.answered.add(input.language)
      if (failure !== null && !toldFailure) {
        toldFailure = true
        logger.debug(
          `[aburi:lsp] a request about ${path} failed (${failureReason(failure)}); later failures in the file are counted and not named`,
        )
      }
      if (failure !== null && isLostServer(failure)) lost = failure
      if (fallback.onRequest(path, failure === null).escalate || lost !== null) {
        failing = true
        fileFellBack = true
      }
      return failure === null
    }

    try {
      const opened = await client.didOpen(uri, lspLanguageId(read.fsPath), read.content, fileBudget)
      if (isLspFailure(opened)) {
        if (isLostServer(opened)) lost = opened
        else logger.warn(`[aburi:lsp] didOpen failed for ${path} (${failureReason(opened)})`)
        fileFellBack = true
      }
    } catch (error) {
      input.signal?.throwIfAborted()
      logger.warn(`[aburi:lsp] didOpen failed for ${path}: ${errorMessage(error)}`)
      fileFellBack = true
    }

    if (!fileFellBack && outOfBudget()) fileFellBack = true

    if (!fileFellBack) {
      stats.requestsIssued += 1
      const docSymbols = await requestDocumentSymbols(client, uri, requestTimeout)
      if (settle(docSymbols)) {
        columns = columnsOf(docSymbols, read.content, file.symbols)
        applyColumns(columns, file.symbols, target.workingById)
      }
    }

    if (!fileFellBack && outOfBudget()) fileFellBack = true

    if (!fileFellBack) {
      await askInJobOrder({
        jobs: file.jobs,
        concurrency,
        mayAsk: () => {
          if (outOfBudget()) fileFellBack = true
          return !fileFellBack
        },
        ask: (job) => requestJobHover(job, client, uri, requestTimeout),
        // Counted here and not where it is asked, as how many requests are already out when a file
        // is given up on depends on the concurrency.
        read: (job, hover) => {
          stats.requestsIssued += 1
          if (!settle(hover)) return !failing
          try {
            const reading = readHover(hover)
            applyHover(job, reading, target)
            hovers.set(job, reading)
          } catch (error) {
            logger.debug(
              `[aburi:lsp] applying hover for ${path}:${job.callLine} threw: ${errorMessage(error)}`,
            )
          }
          return true
        },
      })
    }

    try {
      const closed = await client.didClose(uri, requestTimeout)
      if (isLspFailure(closed)) {
        logger.debug(`[aburi:lsp] didClose failed for ${path} (${failureReason(closed)})`)
      }
    } catch (error) {
      logger.debug(`[aburi:lsp] didClose failed for ${path}: ${errorMessage(error)}`)
    }

    if (fileFellBack) stats.filesFellBack += 1
    else stats.filesEnriched += 1
    // A file that fell back is asked about again, or a later scan would count it as enriched.
    if (!fileFellBack && columns !== null && file.jobs.every((job) => hovers.has(job))) {
      input.fileAnswered(file, {
        columns,
        hovers: file.jobs.map((job) => hovers.get(job) ?? null),
      })
    }
    if (lost !== null) {
      stats.languagesDisabled.add(input.language)
      logger.warn(
        `[aburi:lsp] the ${input.language} server (${input.serverConfig.command}) was lost at ${path}, so ${input.language} falls back to the untyped tier from there on: ${lost.message}${stderrNote(client)}`,
      )
      return
    }
    if (fallback.onFileClose(path, input.language, fileFellBack).escalate) {
      stats.languagesDisabled.add(input.language)
      logger.warn(
        `[aburi:lsp] disabling LSP for ${input.language} after 5 consecutive file fallbacks`,
      )
      return
    }
  }
}

/** Reads what the server answered about `file` in an earlier scan as if it answered now. */
export function readAgain(
  file: LanguageFile,
  { columns, hovers }: FileAnswers,
  target: EnrichmentTarget,
): void {
  applyColumns(columns, file.symbols, target.workingById)
  file.jobs.forEach((job, at) => {
    applyHover(job, hovers[at] ?? null, target)
  })
  target.stats.filesEnriched += 1
}

function joinRoot(workspaceRoot: string, fsPath: string): string {
  const trimmedRoot =
    workspaceRoot.endsWith("/") || workspaceRoot.endsWith("\\")
      ? workspaceRoot.slice(0, -1)
      : workspaceRoot
  return `${trimmedRoot}/${fsPath}`
}

// A server parses a document by the id it was opened under, and one IR language spans several
// of them: a `.tsx` file opened as `typescript` has its JSX read as type assertions.
function lspLanguageIds(language: LanguageId, warnings: string[]): (fsPath: string) => string {
  const guessed = new Set<string | null>()
  return (fsPath) => {
    const extension = fileExtension(fsPath)
    const byExtension = extension === null ? undefined : LSP_LANGUAGE_BY_EXTENSION.get(extension)
    if (byExtension !== undefined) return byExtension
    const guess = language === "ts" ? "typescript" : language
    // A wrong guess still parses, and shows only as hovers that answer nothing, so it is named.
    if (!guessed.has(extension)) {
      guessed.add(extension)
      const files = extension === null ? "files with no extension" : `${extension} files`
      warnings.push(
        `LSP opened ${files} of language ${language} as ${guess}, a guess: no LSP language id is known for them, and a wrong one makes the server misread them.`,
      )
    }
    return guess
  }
}

const LSP_LANGUAGE_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  [".ts", "typescript"],
  [".mts", "typescript"],
  [".cts", "typescript"],
  [".tsx", "typescriptreact"],
  [".js", "javascript"],
  [".mjs", "javascript"],
  [".cjs", "javascript"],
  [".jsx", "javascriptreact"],
  [".vue", "vue"],
  [".svelte", "svelte"],
  [".py", "python"],
  [".go", "go"],
  [".rs", "rust"],
])
