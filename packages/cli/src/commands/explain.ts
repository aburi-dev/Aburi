import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path"
import { type ScanProgress, symbolIdFile, type UnnameableSite, unnameableSite } from "@aburi/core"
import { type ProjectSymbolExplainContext, projectSymbolExplain } from "@aburi/markdown-projection"
import type { IR, Symbol as IRSymbol, SkippedFile, UnresolvedCallDiagnostic } from "@aburi/types"
import { IR_JSON_FILENAME, resolveOutputDir } from "../artifact-paths"
import { loadPinnedConfig, pinConfig } from "../config-load"
import type { LogLevel } from "../env"
import { CliError } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { pathExists } from "../fs-probe"
import { readIR } from "../ir-io"
import type { LogWrite } from "../logger"
import { writeOutputFile } from "../output-file"
import { requireWorkerCount } from "../parser-concurrency"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"
import { runScan } from "./scan"

const MARKDOWN_ARTEFACT = "the explain Markdown"

export interface ExplainOptions {
  cwd?: string
  configPath?: string
  argument: string
  irPath?: string
  outputPath?: string
  noRescan?: boolean
  debugResolution?: boolean
  /** Parser workers for the scan it runs; undefined sizes them to the machine. */
  concurrency?: number
  /** `false` keeps no extraction cache for the scan it runs. */
  cache?: boolean
  /** The most UTF-8 bytes the Markdown of a file's or a glob's Symbols may take. */
  maxBytes?: number
  logLevel?: LogLevel
  log?: LogWrite
  progress?: (progress: ScanProgress) => void
  warn?: WarnFn
}

export type ExplainOutcome =
  | {
      kind: "single"
      markdown: string
      symbol: IRSymbol
      exitCode: ExitCode
      writtenTo: string | null
    }
  | {
      kind: "file" | "glob"
      markdown: string
      /** The Symbols the Markdown shows, in the document's order. */
      symbols: readonly IRSymbol[]
      /** How many more the argument named, after those shown, that `maxBytes` left out. */
      leftOut: number
      exitCode: ExitCode
      writtenTo: string | null
    }
  | { kind: "ambiguous"; candidates: readonly IRSymbol[]; exitCode: ExitCode }
  | { kind: "not-found"; exitCode: ExitCode; coverage: CoverageDoubt | null }
  | {
      kind: "unnameable"
      path: string
      reason: UnnameableSite["reason"]
      unnameablePrefix: string
      exitCode: ExitCode
    }
  | {
      kind: "unknown"
      exitCode: typeof EXIT.GATE
      skipped: SkippedFile
      namedBy: "id" | "path"
    }

export type CoverageDoubt =
  | { kind: "named-losses"; files: readonly [SkippedFile, ...SkippedFile[]] }
  | { kind: "unnamed-losses"; fileCount: number }

export async function runExplain(options: ExplainOptions): Promise<ExplainOutcome> {
  requireWorkerCount(options.concurrency)
  const cwd = options.cwd ?? process.cwd()
  const workspaceRoot = await resolveWorkspaceRoot(cwd)
  assertDebugResolutionCombination(options)
  const resolved = await readOrScanIR(cwd, workspaceRoot, options)
  const outcome = withScanFault(
    await locate(resolved, cwd, workspaceRoot, options),
    resolved.scanFaulted,
  )
  if ("writtenTo" in outcome && outcome.writtenTo !== null) {
    await writeOutputFile(
      { command: "explain", artefact: MARKDOWN_ARTEFACT, path: outcome.writtenTo },
      outcome.markdown,
    )
  }
  return outcome
}

function withScanFault(outcome: ExplainOutcome, scanFaulted: boolean): ExplainOutcome {
  if (!scanFaulted) return outcome
  return { ...outcome, exitCode: EXIT.GATE }
}

async function locate(
  resolved: ResolvedIR,
  cwd: string,
  workspaceRoot: string,
  options: ExplainOptions,
): Promise<ExplainOutcome> {
  const ir = resolved.ir
  const explainContext = explainContextOf(ir, resolved.unresolvedCalls)

  const arg = options.argument
  const outputPath = options.outputPath === undefined ? null : resolve(cwd, options.outputPath)
  const skippedByPath = new Map<string, SkippedFile>()
  for (const file of ir.stats.skippedFiles ?? []) skippedByPath.set(file.path, file)
  const coverage = coverageDoubt(ir)

  if (arg.includes("#")) {
    const hit = ir.symbols.find((s) => s.id === arg)
    if (hit !== undefined) {
      const markdown = projectSymbolExplain(hit, explainContext)
      return {
        kind: "single",
        markdown,
        symbol: hit,
        exitCode: EXIT.SUCCESS,
        writtenTo: outputPath,
      }
    }
    const claimed = symbolIdFile(arg)
    if (claimed !== null) return missed(skippedByPath.get(claimed), "id", coverage)
  }

  const nativeRelative = relative(workspaceRoot, resolve(cwd, arg))
  const spelled = sep === "/" ? nativeRelative : nativeRelative.split(sep).join("/")
  // A path on another Windows drive comes back absolute: outside the workspace, not a name.
  const unnameable = isAbsolute(nativeRelative) ? null : unnameableSite(spelled)
  // Without a `/` only a file on disk is a path: `A::create` is a qualified name to match.
  if (unnameable !== null && (arg.includes("/") || (await pathExists(resolve(cwd, arg))))) {
    return {
      kind: "unnameable",
      path: spelled,
      reason: unnameable.reason,
      unnameablePrefix: unnameable.prefix,
      exitCode: EXIT.GATE,
    }
  }

  const documentPath = spelled.normalize("NFC")
  const skipped = skippedByPath.get(documentPath)
  const [first, ...rest] = ir.symbols.filter((s) => s.source.file === documentPath)
  if (first !== undefined) {
    return {
      kind: "file",
      ...explainedWithin([first, ...rest], explainContext, options.maxBytes, {
        named: `in "${documentPath}"`,
        remedy: "explain the others by id",
      }),
      exitCode: EXIT.SUCCESS,
      writtenTo: outputPath,
    }
  }
  // Without a `/`, a file the document says nothing of may share its name with a Symbol.
  if (skipped !== undefined || (arg.includes("/") && (await pathExists(resolve(cwd, arg))))) {
    return missed(skipped, "path", coverage)
  }

  if (isGlob(arg)) {
    const matching = globMatcher(arg)
    const [first, ...rest] = ir.symbols.filter((s) => matching(s.name))
    if (first === undefined) return { kind: "not-found", exitCode: EXIT.RUNTIME, coverage }
    return {
      kind: "glob",
      ...explainedWithin([first, ...rest], explainContext, options.maxBytes, {
        named: `that match "${arg}"`,
        remedy: "narrow the pattern",
      }),
      exitCode: EXIT.SUCCESS,
      writtenTo: outputPath,
    }
  }

  const named = ir.symbols.filter((s) => s.name === arg)
  const matches = named.length > 0 ? named : ir.symbols.filter((s) => s.name.includes(arg))
  const [only, second] = matches
  if (only === undefined) return { kind: "not-found", exitCode: EXIT.RUNTIME, coverage }
  if (second !== undefined) {
    return { kind: "ambiguous", candidates: matches, exitCode: EXIT.INPUT_ERROR }
  }
  const markdown = projectSymbolExplain(only, explainContext)
  return {
    kind: "single",
    markdown,
    symbol: only,
    exitCode: EXIT.SUCCESS,
    writtenTo: outputPath,
  }
}

/** What a Symbol's explanation reads from the rest of `ir`, and from the scan that wrote it. */
export function explainContextOf(
  ir: IR,
  unresolvedCalls: readonly UnresolvedCallDiagnostic[] | null,
): ProjectSymbolExplainContext {
  return {
    dependencies: ir.dependencies,
    ...(unresolvedCalls === null ? {} : { unresolvedCalls }),
    ...(ir.stats.declinedCalls === undefined ? {} : { declinedCalls: ir.stats.declinedCalls }),
  }
}

const SYMBOL_BREAK = "\n---\n\n"

/**
 * The explain pages of `symbols`, joined, or of as many of them as fit in `maxBytes` under a note
 * saying how many are shown. The first is kept whatever its size: an empty answer helps no one.
 */
function explainedWithin(
  symbols: readonly [IRSymbol, ...IRSymbol[]],
  context: ProjectSymbolExplainContext,
  maxBytes: number | undefined,
  said: { readonly named: string; readonly remedy: string },
): { markdown: string; symbols: readonly IRSymbol[]; leftOut: number } {
  const pages = symbols.map((symbol) => projectSymbolExplain(symbol, context))
  const whole = pages.join(SYMBOL_BREAK)
  if (maxBytes === undefined || pages.length === 1 || byteLength(whole) <= maxBytes) {
    return { markdown: whole, symbols, leftOut: 0 }
  }
  const within = `to keep this answer within ${maxBytes} bytes`
  const noteFor = (shown: number, budget: string): string => {
    const which =
      shown === 1
        ? `The first of ${symbols.length} Symbols ${said.named} is shown`
        : `The first ${shown} of ${symbols.length} Symbols ${said.named} are shown`
    return `> ⚠ **${which}**, ${budget}: ${said.remedy}, or raise --max-bytes.\n\n`
  }
  let shown = 1
  let size = byteLength(pages[0] ?? "")
  for (let next = 1; next < pages.length - 1; next++) {
    const grown = size + byteLength(SYMBOL_BREAK) + byteLength(pages[next] ?? "")
    if (grown + byteLength(noteFor(next + 1, within)) > maxBytes) break
    shown = next + 1
    size = grown
  }
  const fits = size + byteLength(noteFor(shown, within)) <= maxBytes
  const over = `and ${size > maxBytes ? "it alone" : "with this note it"} is over ${maxBytes} bytes`
  return {
    markdown: noteFor(shown, fits ? within : over) + pages.slice(0, shown).join(SYMBOL_BREAK),
    symbols: symbols.slice(0, shown),
    leftOut: symbols.length - shown,
  }
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

function isGlob(argument: string): boolean {
  return argument.includes("*") || argument.includes("?")
}

/** Whether a whole name is spelled by `pattern`: `*` for any run of characters, `?` for one. */
function globMatcher(pattern: string): (name: string) => boolean {
  const wanted = Array.from(pattern)
  return (name) => {
    const spelled = Array.from(name)
    let at = 0
    let read = 0
    // The last `*` read, and where in the name the pattern after it is tried next.
    let star = -1
    let retryAt = 0
    while (read < spelled.length) {
      const next = wanted[at]
      if (next === "*") {
        star = at++
        retryAt = read
      } else if (next !== undefined && (next === "?" || next === spelled[read])) {
        at++
        read++
      } else if (star !== -1) {
        at = star + 1
        read = ++retryAt
      } else {
        return false
      }
    }
    while (wanted[at] === "*") at++
    return at === wanted.length
  }
}

function missed(
  skipped: SkippedFile | undefined,
  namedBy: "id" | "path",
  coverage: CoverageDoubt | null,
): ExplainOutcome {
  if (skipped === undefined) return { kind: "not-found", exitCode: EXIT.RUNTIME, coverage }
  return { kind: "unknown", exitCode: EXIT.GATE, skipped, namedBy }
}

function coverageDoubt(ir: IR): CoverageDoubt | null {
  const skippedFiles = ir.stats.skippedFiles
  if (skippedFiles !== undefined) {
    const [first, ...rest] = skippedFiles
    if (first === undefined) return null
    return { kind: "named-losses", files: [first, ...rest] }
  }
  const unnamed = ir.stats.totalFiles - ir.stats.parsedFiles
  if (unnamed <= 0) return null
  return { kind: "unnamed-losses", fileCount: unnamed }
}

function assertDebugResolutionCombination(options: ExplainOptions): void {
  if (options.debugResolution !== true) return
  if (options.noRescan) {
    throw new CliError(
      "--debug-resolution needs a fresh scan (the IR does not keep the per-call buckets), so it cannot be combined with --no-rescan.",
      "input-error",
    )
  }
  if (options.irPath !== undefined) {
    throw new CliError(
      "--debug-resolution needs a fresh scan (the IR does not keep the per-call buckets), so it cannot read an existing --ir file.",
      "input-error",
    )
  }
}

interface ResolvedIR {
  ir: IR
  unresolvedCalls: readonly UnresolvedCallDiagnostic[] | null
  scanFaulted: boolean
}

async function readOrScanIR(
  cwd: string,
  workspaceRoot: string,
  options: ExplainOptions,
): Promise<ResolvedIR> {
  const wantsDiagnostics = options.debugResolution === true

  if (!wantsDiagnostics) {
    const explicit = options.irPath === undefined ? null : resolve(cwd, options.irPath)
    if (explicit !== null) {
      return { ir: await readIR(explicit), unresolvedCalls: null, scanFaulted: false }
    }

    const { output } = (await loadPinnedConfig(await pinConfig(cwd, options.configPath))).config
    const candidates = irSearchPath(cwd, workspaceRoot, output?.dir)
    const [nearest] = candidates
    for (const candidate of candidates) {
      if (await pathExists(candidate)) {
        if (candidate !== nearest) {
          options.warn?.(`⚠ Answering from ${candidate}; there is no IR under ${resolve(cwd)}.`)
        }
        return { ir: await readIR(candidate), unresolvedCalls: null, scanFaulted: false }
      }
    }

    if (options.noRescan) {
      const rest =
        candidates.length > 1 ? `, nor in any directory up to ${resolve(workspaceRoot)}` : ""
      const remedy =
        output?.format === "md"
          ? `The config's output.format "md" keeps \`aburi scan\` from writing one: run \`aburi scan --format both\`, or pass --ir <path>.`
          : "Run `aburi scan` first or pass --ir <path>."
      throw new CliError(
        `No IR file at ${nearest}${rest}, and --no-rescan was set. ${remedy}`,
        "input-error",
      )
    }
  }

  const scanOptions: Parameters<typeof runScan>[0] = {
    cwd,
    command: "explain",
    format: "json",
    ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
    ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(options.cache === false ? { cacheDirectory: null } : {}),
    ...(options.log === undefined ? {} : { log: options.log }),
    ...(options.progress === undefined ? {} : { progress: options.progress }),
    ...(options.warn === undefined ? {} : { incidents: { warn: options.warn } }),
  }
  const report = await runScan(scanOptions)
  if (report.irPath === null) {
    throw new CliError("Scan produced no IR file for aburi explain.", "runtime-error")
  }
  return {
    ir: await readIR(report.irPath),
    unresolvedCalls: wantsDiagnostics ? report.unresolvedCalls : null,
    scanFaulted: report.exitCode !== EXIT.SUCCESS,
  }
}

function irSearchPath(
  cwd: string,
  workspaceRoot: string,
  outputDir: string | undefined,
): readonly [string, ...string[]] {
  const first = join(resolveOutputDir(cwd, undefined, outputDir), IR_JSON_FILENAME)
  const paths: [string, ...string[]] = [first]
  const root = resolve(workspaceRoot)
  let directory = resolve(cwd)
  while (directory !== root) {
    const parent = dirname(directory)
    if (parent === directory) break
    directory = parent
    const candidate = join(resolveOutputDir(directory, undefined, outputDir), IR_JSON_FILENAME)
    if (!paths.includes(candidate)) paths.push(candidate)
  }
  return paths
}
