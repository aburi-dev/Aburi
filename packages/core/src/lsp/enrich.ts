import type {
  Config,
  Symbol as IRSymbol,
  LanguageId,
  Logger,
  LspServerConfig,
  SymbolId,
} from "@aburi/types"
import { NO_THIS_BINDINGS, type ThisBindingSites } from "../call-site"
import { groupBy } from "../collections"
import { silentLogger } from "../logger"
import { compareBy, compareCodeUnit } from "../order"
import {
  createLspClient,
  errorMessage,
  failureReason,
  isLspFailure,
  type LspClient,
} from "./client"
import { createFallbackState } from "./fallback"
import {
  type EnrichmentTarget,
  enrichLanguageFiles,
  type LanguageFile,
  languageFiles,
  readAgain,
} from "./file-pass"
import {
  type AnswerKeeping,
  answersByFile,
  answersKey,
  type FileAnswers,
  keptAnswers,
  type LspAnswers,
  noLspAnswers,
} from "./kept-answers"
import { initializeInputOf, shutDown, startServer } from "./startup"
import { createStatsBuilder, finalizeStats, type LspProducerStats } from "./stats"

export interface ReadFile {
  content: string
  /** Relative to `workspaceRoot`, as the filesystem spells it — not as the Document does. */
  fsPath: string
}

export interface EnrichmentInput {
  symbols: readonly IRSymbol[]
  workspaceRoot: string
  /**
   * Absolute: the checkout a server is looked for and started in, where `workspaceRoot` is another
   * of the same repository without its dependencies. The server still reads `workspaceRoot`.
   */
  installedRoot?: string
  fileContents: ReadonlyMap<string, ReadFile>
  lspConfig: Config["lsp"] | undefined
  /** Languages to start no server for, reported as disabled as one whose server is lost is. */
  withoutLanguages?: ReadonlySet<LanguageId>
  /** Left out, the servers are asked about every file and the result keeps no answers. */
  keeping?: AnswerKeeping
  /**
   * The loaded language plugins' ids. Without them an unknown `lsp.servers` key cannot be told
   * from a plugin that was not loaded, so `null` checks no key.
   */
  languageIds: readonly LanguageId[] | null
  /** What `this` is at each call site, as the language plugin recorded it. */
  thisBindings?: ThisBindingSites
  logger?: Logger
  serverFactory?: ServerFactory
  now?: () => number
  /** Checked before each language's server starts and before each file it is asked about. */
  signal?: AbortSignal
}

export interface EnrichmentResult {
  symbols: IRSymbol[]
  receiverHints: ReadonlyMap<string, ReceiverHint>
  implementerHints: ReadonlyMap<SymbolId, readonly SymbolId[]>
  stats: LspProducerStats | undefined
  /** The languages an answer was read for, now or from `keeping`, whether or not its server was then lost. */
  answeredLanguages: readonly LanguageId[]
  /** For a later scan's `keeping`: the last of each file whose every request was answered. Absent without one. */
  answers?: LspAnswers
  /** Returned rather than logged, so a caller that scans twice can say which scan each came from. */
  warnings: readonly string[]
}

export interface ReceiverHint {
  kind: "this" | "super"
  targetSymbolId: SymbolId
}

export type ServerFactory = (
  language: LanguageId,
  serverConfig: LspServerConfig,
  /** The directory the server is looked for and started in. */
  serverRoot: string,
) => Promise<LspClient | null> | LspClient | null

export async function enrichWithLsp(input: EnrichmentInput): Promise<EnrichmentResult> {
  if (input.lspConfig?.enabled !== true) return untouched(input.symbols, [])
  const servers = input.lspConfig.servers ?? {}
  const warnings = serverKeyWarnings(Object.keys(servers), input.languageIds)

  const logger: Logger = input.logger ?? silentLogger
  const stats = createStatsBuilder(false)
  const fallback = createFallbackState()
  const workingSymbols = input.symbols.map(cloneSymbol)
  const target: EnrichmentTarget = {
    workingById: new Map(workingSymbols.map((symbol) => [symbol.id, symbol])),
    receiverHints: new Map(),
    stats,
  }
  const answered = new Set<LanguageId>()
  const answers = new Map<string, FileAnswers>()
  const kept = answersByFile(input.keeping?.answers ?? noLspAnswers())
  const factory = input.serverFactory ?? defaultServerFactory
  const disableLanguage = (language: LanguageId, warning: string): void => {
    logger.warn(warning)
    stats.languagesDisabled.add(language)
  }

  const symbolsByLanguage = groupBy(input.symbols, (symbol) => symbol.language)
  for (const [language, langSymbols] of [...symbolsByLanguage].sort(compareBy(([id]) => id))) {
    const serverConfig = servers[language]
    if (serverConfig === undefined) continue
    input.signal?.throwIfAborted()
    stats.enabled = true
    if (input.withoutLanguages?.has(language) === true) {
      stats.languagesDisabled.add(language)
      continue
    }

    const files = languageFiles(
      langSymbols,
      input.fileContents,
      input.thisBindings ?? NO_THIS_BINDINGS,
    )
    const keys = new Map<LanguageFile, string>()
    let toAsk = files
    if (input.keeping !== undefined) {
      const { keeping } = input
      toAsk = files.filter((file) => {
        const given = kept.get(file.path)
        // Handed on even where they are not read, as an edit is often taken back.
        if (given !== undefined) answers.set(file.path, given)
        const key = answersKey(file, serverConfig, keeping)
        if (key !== null) keys.set(file, key)
        if (key === null || given?.key !== key) return true
        readAgain(file, given, target)
        answered.add(language)
        return false
      })
      if (toAsk.length === 0) continue
    }

    let client: LspClient | null
    try {
      client = await factory(language, serverConfig, input.installedRoot ?? input.workspaceRoot)
    } catch (error) {
      disableLanguage(
        language,
        `[aburi:lsp] failed to spawn server for ${language}: ${errorMessage(error)}`,
      )
      continue
    }
    if (client === null) {
      disableLanguage(language, `[aburi:lsp] server not available for ${language}`)
      continue
    }

    try {
      const initResult = await client.initialize(
        initializeInputOf(serverConfig, input.workspaceRoot),
      )
      if (isLspFailure(initResult)) {
        disableLanguage(
          language,
          `[aburi:lsp] initialize failed for ${language} (${failureReason(initResult)}); falling back to untyped tier for this language`,
        )
        continue
      }
      await enrichLanguageFiles({
        language,
        serverConfig,
        client,
        files: toAsk,
        target,
        workspaceRoot: input.workspaceRoot,
        fileAnswered: (file, given) => {
          const key = keys.get(file)
          if (key !== undefined) answers.set(file.path, { key, ...given })
        },
        answered,
        fallback,
        warnings,
        logger,
        now: input.now ?? (() => performance.now()),
        ...(input.signal === undefined ? {} : { signal: input.signal }),
      })
    } catch (error) {
      // The file loop's abort lands here too, and must end the scan rather than disable the language.
      input.signal?.throwIfAborted()
      disableLanguage(
        language,
        `[aburi:lsp] enrichment for ${language} threw (${errorMessage(error)}); falling back to untyped tier for this language`,
      )
      logger.debug(`[aburi:lsp] enrichment for ${language} threw`, {
        language,
        error: error instanceof Error ? error.name : typeof error,
        stack: error instanceof Error ? error.stack : undefined,
      })
    } finally {
      await safeShutdown(client, language, logger)
    }
  }

  return {
    symbols: workingSymbols,
    receiverHints: target.receiverHints,
    implementerHints: new Map(),
    stats: finalizeStats(stats),
    answeredLanguages: [...answered],
    ...(input.keeping === undefined ? {} : { answers: keptAnswers(answers) }),
    warnings,
  }
}

function untouched(symbols: readonly IRSymbol[], warnings: readonly string[]): EnrichmentResult {
  return {
    symbols: [...symbols],
    receiverHints: new Map(),
    implementerHints: new Map(),
    stats: undefined,
    answeredLanguages: [],
    warnings,
  }
}

function serverKeyWarnings(
  keys: readonly string[],
  languageIds: readonly LanguageId[] | null,
): string[] {
  if (languageIds === null) return []
  const known = new Set<string>(languageIds)
  const loaded = [...known].sort(compareCodeUnit).join(", ") || "none"
  const configured = [...keys].sort(compareCodeUnit)
  if (!configured.some((key) => known.has(key))) {
    return [
      `No lsp.servers key names a loaded language plugin (configured: ${configured.join(", ") || "none"}; loaded: ${loaded}), so LSP enrichment starts no server.`,
    ]
  }
  return configured
    .filter((key) => !known.has(key))
    .map(
      (key) =>
        `lsp.servers.${key} matches no loaded language plugin (loaded: ${loaded}); its server is never started.`,
    )
}

function cloneSymbol(symbol: IRSymbol): IRSymbol {
  return {
    ...symbol,
    source: { ...symbol.source },
    component: symbol.component ?? null,
    signature: symbol.signature == null ? null : cloneSignature(symbol.signature),
    calls: symbol.calls.map((c) => ({ ...c })),
    decorators: symbol.decorators.map((d) => ({ ...d })),
    rules: symbol.rules.map((r) => ({ ...r })),
    effects: symbol.effects.map((e) => ({ ...e })),
    ...(symbol.middleware === undefined ? {} : { middleware: [...symbol.middleware] }),
    fingerprint: { ...symbol.fingerprint },
  }
}

function cloneSignature(
  signature: NonNullable<IRSymbol["signature"]>,
): NonNullable<IRSymbol["signature"]> {
  return {
    inputs: signature.inputs.map((i) =>
      i.bindings === undefined ? { ...i } : { ...i, bindings: [...i.bindings] },
    ),
    outputs: [...signature.outputs],
    throws: [...signature.throws],
    async: signature.async,
    generator: signature.generator,
    typeParameters: [...signature.typeParameters],
    ...(signature.inferredThrows === undefined
      ? {}
      : { inferredThrows: [...signature.inferredThrows] }),
    ...(signature.overloads === undefined
      ? {}
      : { overloads: signature.overloads.map(cloneSignature) }),
    ...(signature.positionalTypes === undefined
      ? {}
      : { positionalTypes: signature.positionalTypes.map((entry) => ({ ...entry })) }),
  }
}

async function safeShutdown(
  client: LspClient,
  language: LanguageId,
  logger: Logger,
): Promise<void> {
  const stranded = await shutDown(client)
  if (stranded === null) return
  logger.warn(
    `[aburi:lsp] shutting down the ${language} server failed (${stranded}); it may still be running`,
  )
}

async function defaultServerFactory(
  _language: LanguageId,
  serverConfig: LspServerConfig,
  serverRoot: string,
): Promise<LspClient | null> {
  const server = await startServer(serverConfig, serverRoot)
  return server instanceof Error ? null : createLspClient(server)
}
