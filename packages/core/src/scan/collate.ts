import type {
  DeclinedCall,
  ImportEdge,
  Injection,
  Symbol as IRSymbol,
  Logger,
  ParseError,
  ProviderRegistration,
  RouteDeclaration,
  SymbolId,
  ThisBinding,
} from "@aburi/types"
import type {
  ClassHeritage,
  ClassHeritages,
  DeclaredInterfaces,
  DeclaredReceiverTypes,
  Injections,
  Providers,
  ReceiverCalls,
  ReturnSource,
  ReturnSources,
  RouteDeclarations,
  ThisBindingSites,
  ValueTypes,
} from "../call-site"
import type { MappedSpecifier } from "../callgraph-specifier"
import { countBy } from "../collections"
import { CoreError, REPORT_BUG } from "../errors"
import { symbolIdFile } from "../id"
import type { ReadFile } from "../lsp"
import type { ClassifyFailure } from "./classify-calls"
import type { DiscoveredFile, SkippedFile } from "./discover"
import type { FileExtraction, FileOutcome } from "./extract-file"
import { type ExtractionEvent, edgesReadOnce } from "./extraction-events"
import type {
  EffectPluginFaults,
  ExtractedFile,
  FileFault,
  ParseFailedFile,
  TreeReleaseFailure,
} from "./pipeline"
import {
  type ClassifyTimeoutEvent,
  EFFECT_PLUGIN_CALL_METHODS,
  type EffectPluginCallMethod,
  type ParseTimeoutEvent,
} from "./timeout"
import type { UndeclaredVocabOccurrence } from "./vocab"

/** How a plugin that failed a method is said: what it was asked, and what its answer is read as. */
const FAILED_METHOD: Readonly<
  Record<EffectPluginCallMethod, { asking: string; asked: string; answer: string; readAs: string }>
> = {
  classify: {
    asking: "classifying",
    asked: "calls",
    answer: "object",
    readAs: "the plugin's null",
  },
  dropsCall: {
    asking: "deciding whether to drop",
    asked: "calls",
    answer: "boolean",
    readAs: "false",
  },
  classifyAccess: {
    asking: "classifying a read or a write of",
    asked: "members",
    answer: "object",
    readAs: "the plugin's null",
  },
}

export interface ExtractionFailure {
  file: string
  message: string
  code?: string
}

export interface ParseErrorRecord {
  file: string
  errors: readonly ParseError[]
}

export interface ExtractedFiles {
  symbols: IRSymbol[]
  skipped: SkippedFile[]
  parseErrors: ParseErrorRecord[]
  timeoutEvents: ClassifyTimeoutEvent[]
  parseTimeouts: ParseTimeoutEvent[]
  extractionFailures: ExtractionFailure[]
  treeReleaseFailures: TreeReleaseFailure[]
  classifyFailures: ClassifyFailure[]
  undeclaredVocab: UndeclaredVocabOccurrence[]
  importsByFile: Map<string, readonly ImportEdge[]>
  /** By file: the package it declares apart from its directory's, where it declares one. */
  separatePackages: Map<string, string>
  /** By file: the names its own statements export, where its language says. */
  exportedNames: Map<string, readonly string[]>
  /** By file the Document holds: the directives its module opens with, where it opens with any. */
  directives: Map<string, readonly string[]>
  fileContents: Map<string, ReadFile>
  dynamicCallSites: Set<string>
  declinedCalls: DeclinedCall[]
  thisBindings: ThisBindingSites
  declaredReceiverTypes: DeclaredReceiverTypes
  importedReceivers: Set<string>
  unboundHeads: Set<string>
  localHeads: Set<string>
  wrappedReferences: Set<string>
  classHeritages: ClassHeritages
  declaredInterfaces: DeclaredInterfaces
  injections: Injections
  providers: Providers
  routeDeclarations: RouteDeclarations
  valueTypes: ValueTypes
  returnSources: ReturnSources
  receiverCalls: ReceiverCalls
  /** By importing file, then by bare specifier: the paths its language maps the specifier to. */
  specifierPaths: Map<string, ReadonlyMap<string, MappedSpecifier>>
}

type Ran = Extract<FileOutcome, { kind: "ran" }>

/**
 * Folds each file's extraction into the scan's, in file order and saying what each said, so
 * where a file was extracted changes nothing the scan reports.
 */
export class ExtractionCollator {
  readonly #files: readonly DiscoveredFile[]
  readonly #logger: Logger
  readonly #thisBindings: Record<ThisBinding, Set<string>> = {
    class: new Set(),
    instance: new Set(),
  }
  readonly #declaredReceiverTypes = new Map<string, string>()
  readonly #classHeritages = new Map<SymbolId, ClassHeritage>()
  readonly #declaredInterfaces = new Map<SymbolId, readonly string[]>()
  readonly #injections = new Map<SymbolId, readonly Injection[]>()
  readonly #providers = new Map<SymbolId, readonly ProviderRegistration[]>()
  readonly #routeDeclarations = new Map<SymbolId, readonly RouteDeclaration[]>()
  readonly #valueTypes = new Map<SymbolId, string>()
  readonly #returnSources = new Map<SymbolId, ReturnSource>()
  readonly #receiverCalls = new Map<string, string>()
  readonly #out: ExtractedFiles = {
    symbols: [],
    skipped: [],
    parseErrors: [],
    timeoutEvents: [],
    parseTimeouts: [],
    extractionFailures: [],
    treeReleaseFailures: [],
    classifyFailures: [],
    undeclaredVocab: [],
    importsByFile: new Map(),
    separatePackages: new Map(),
    exportedNames: new Map(),
    directives: new Map(),
    fileContents: new Map(),
    dynamicCallSites: new Set(),
    declinedCalls: [],
    thisBindings: this.#thisBindings,
    declaredReceiverTypes: this.#declaredReceiverTypes,
    importedReceivers: new Set(),
    unboundHeads: new Set(),
    localHeads: new Set(),
    wrappedReferences: new Set(),
    classHeritages: this.#classHeritages,
    declaredInterfaces: this.#declaredInterfaces,
    injections: this.#injections,
    providers: this.#providers,
    routeDeclarations: this.#routeDeclarations,
    valueTypes: this.#valueTypes,
    returnSources: this.#returnSources,
    receiverCalls: this.#receiverCalls,
    specifierPaths: new Map(),
  }
  readonly #onceSeen = new Set<string>()
  readonly #resolverLinesSaid = new Set<string>()
  readonly #resolverFaults: string[] = []
  readonly #refusedDeclarations: string[] = []
  readonly #releaseWarned = new Set<string>()
  readonly #classifyWarned = new Set<string>()
  #next = 0

  constructor(files: readonly DiscoveredFile[], logger: Logger) {
    this.#files = files
    this.#logger = logger
  }

  /** Throws the error of an extraction that ends the run, as the run would have at that file. */
  add(extraction: FileExtraction): void {
    const file = this.#files[extraction.fileId]
    if (extraction.fileId !== this.#next || file === undefined) {
      throw outOfOrder(`file ${extraction.fileId}`, `file ${this.#next}`)
    }
    this.#next += 1
    const released = this.#replay(extraction.events)
    this.#settle(file, extraction.outcome, released)
  }

  finish(): ExtractedFiles {
    if (this.#next !== this.#files.length) {
      throw outOfOrder("the end of extraction", `file ${this.#next}`)
    }
    for (const [plugin, count] of countBy(this.#out.treeReleaseFailures, (f) => f.plugin)) {
      if (count > 1) {
        this.#logger.warn(`Plugin ${plugin} failed to release ${count} parse trees over this run.`)
      }
    }
    for (const method of EFFECT_PLUGIN_CALL_METHODS) {
      const failures = this.#out.classifyFailures.filter((f) => f.method === method)
      for (const [plugin, count] of countBy(failures, (f) => f.plugin)) {
        if (count > 1) {
          const { asking, asked, answer } = FAILED_METHOD[method]
          this.#logger.warn(
            `Plugin ${plugin} threw, or answered no ${answer}, ${asking} ${count} ${asked} over this run.`,
          )
        }
      }
    }
    for (const [plugin, count] of countBy(this.#resolverFaults, (name) => name)) {
      if (count > 1) {
        this.#logger.warn(
          `Plugin ${plugin}: its import resolver failed ${count} times over this run.`,
        )
      }
    }
    for (const [plugin, count] of countBy(this.#refusedDeclarations, (name) => name)) {
      if (count > 1) {
        this.#logger.warn(
          `Plugin ${plugin} declared ${count} routes, requests or lists of clauses that the scan leaves out over this run.`,
        )
      }
    }
    return this.#out
  }

  #replay(events: readonly ExtractionEvent[]): TreeReleaseFailure[] {
    const fresh = events.filter((event) => {
      const once = onceOf(event)
      if (once === undefined) return true
      if (this.#onceSeen.has(once)) return false
      this.#onceSeen.add(once)
      return true
    })

    const released: TreeReleaseFailure[] = []
    for (const event of fresh) {
      switch (event.kind) {
        case "log":
          this.#logger[event.level](event.message, event.meta)
          break
        case "resolver-log": {
          const line = `${event.plugin}\0${event.level}\0${event.message}`
          if (this.#resolverLinesSaid.has(line)) break
          this.#resolverLinesSaid.add(line)
          this.#logger[event.level](event.message, event.meta)
          break
        }
        case "resolver-fault": {
          const first = !this.#resolverFaults.includes(event.plugin)
          this.#resolverFaults.push(event.plugin)
          if (first) {
            this.#logger.warn(
              `${event.message} A name imported through one of its path aliases is attributed ` +
                "to the specifier as written.",
            )
          } else this.#logger.debug(`scan/import-origins: ${event.message}`)
          break
        }
        case "declaration-refused": {
          const first = !this.#refusedDeclarations.includes(event.plugin)
          this.#refusedDeclarations.push(event.plugin)
          if (first) this.#logger.warn(event.message)
          else this.#logger.debug(`scan/endpoints: ${event.message}`)
          break
        }
        case "companion-unparsed":
          this.#logger.debug(event.message)
          break
        case "tree-release-failure":
          released.push(event.failure)
          break
        default:
          throw unhandled("event", event satisfies never)
      }
    }
    return released
  }

  #settle(file: DiscoveredFile, outcome: FileOutcome, released: TreeReleaseFailure[]): void {
    const out = this.#out
    switch (outcome.kind) {
      case "unroutable":
        out.skipped.push({
          path: file.path,
          reason: "unroutable",
          detail: "extension survived discovery filter but no plugin claims it",
        })
        return
      case "vanished":
        out.skipped.push({ path: file.path, reason: "unreadable", detail: outcome.detail })
        this.#logger.warn(
          `Skipped ${file.path}: it was no longer a file by the time it was read — ${outcome.detail}`,
        )
        return
      case "fatal":
        this.#release(released)
        throw outcome.error
      case "threw":
        this.#withdraw(file, outcome.message, outcome.code, `extraction threw — ${outcome.message}`)
        this.#effectPluginsFailed(outcome)
        this.#release(released)
        return
      case "crashed":
        this.#withdraw(file, outcome.detail, "extraction-thread-ended", outcome.detail)
        return
      case "ran":
        this.#release(released)
        this.#ran(file, outcome)
        return
      default:
        throw unhandled("file outcome", outcome satisfies never)
    }
  }

  #withdraw(file: DiscoveredFile, message: string, code: string | undefined, said: string): void {
    this.#out.skipped.push({ path: file.path, reason: "extraction-failed", detail: message })
    this.#out.extractionFailures.push({
      file: file.path,
      message,
      ...(code === undefined ? {} : { code }),
    })
    this.#logger.warn(`Skipped ${file.path}: ${said}`)
  }

  #release(released: readonly TreeReleaseFailure[]): void {
    for (const failure of released) {
      this.#out.treeReleaseFailures.push(failure)
      if (this.#releaseWarned.has(failure.plugin)) continue
      this.#releaseWarned.add(failure.plugin)
      this.#logger.warn(
        `Plugin ${failure.plugin} did not release the parse tree for ${failure.file}: ${failure.detail}. ` +
          "A tree the plugin does not free is not reclaimed by the garbage collector, so a long " +
          "enough run exhausts the parser's heap.",
      )
    }
  }

  #parsed(result: ExtractedFile | ParseFailedFile): void {
    this.#out.importsByFile.set(result.path, result.imports)
    if (result.separatePackage !== null) {
      this.#out.separatePackages.set(result.path, result.separatePackage)
    }
    if (result.exportedNames.length > 0) {
      this.#out.exportedNames.set(result.path, result.exportedNames)
    }
  }

  #effectPluginsFailed({ timeoutEvents, classifyFailures }: EffectPluginFaults): void {
    this.#out.timeoutEvents.push(...timeoutEvents)
    for (const failure of classifyFailures) {
      this.#out.classifyFailures.push(failure)
      const once = `${failure.method}\0${failure.plugin}`
      if (this.#classifyWarned.has(once)) continue
      this.#classifyWarned.add(once)
      const { asking, readAs } = FAILED_METHOD[failure.method]
      const verb = failure.cause === "threw" ? `threw ${asking}` : asking
      this.#logger.warn(
        `Plugin ${failure.plugin} ${verb} ${failure.target} at ${failure.file}:${failure.line}: ${failure.message}. ` +
          `Read as ${readAs}; the next plugin is asked.`,
      )
    }
  }

  #ran(file: DiscoveredFile, { result, content, undeclaredVocab }: Ran): void {
    const out = this.#out
    // One thread remembers a file's edges once it has extracted it, so what a later read says
    // belongs to no file.
    if (result.kind !== "parse-timeout") this.#onceSeen.add(edgesReadOnce(file.path))
    if (result.parseErrors.length > 0) {
      out.parseErrors.push({ file: file.path, errors: result.parseErrors })
    }
    switch (result.kind) {
      case "parse-timeout": {
        const spent = Math.round(result.timeout.elapsedMs)
        const budget = result.timeout.budgetMs
        out.parseTimeouts.push(result.timeout)
        out.skipped.push({
          path: file.path,
          reason: result.kind,
          detail: `extraction reached ${spent}ms, exceeding parseTimeoutMs (${budget}ms)`,
        })
        this.#logger.warn(
          `Skipped ${file.path}: extraction reached ${spent}ms, exceeding parseTimeoutMs (${budget}ms). Override with config.parseTimeoutMs.`,
        )
        return
      }
      case "parse-failed": {
        const detail = describeParseFailure(result.parseErrors)
        out.skipped.push({ path: file.path, reason: result.kind, detail })
        this.#logger.warn(`Skipped ${file.path}: ${detail}`)
        this.#parsed(result)
        return
      }
      case "extracted": {
        const fault = result.fault ?? describeIdFault(result.symbols, file.path)
        if (fault !== null) {
          out.skipped.push({ path: file.path, reason: "extraction-failed", detail: fault.message })
          out.extractionFailures.push({ file: file.path, message: fault.message, code: fault.code })
          this.#logger.warn(`Skipped ${file.path}: ${fault.message}`)
          this.#effectPluginsFailed(result)
          this.#parsed(result)
          return
        }
        out.undeclaredVocab.push(...undeclaredVocab)
        out.fileContents.set(file.path, { content, fsPath: file.fsPath })
        this.#effectPluginsFailed(result)
        out.symbols.push(...result.symbols)
        this.#parsed(result)
        if (result.directives.length > 0) out.directives.set(result.path, result.directives)
        for (const key of result.dynamicCallSites) out.dynamicCallSites.add(key)
        out.declinedCalls.push(...result.declinedCalls)
        for (const [key, binding] of result.thisBindings) this.#thisBindings[binding].add(key)
        // A key names its Symbol, and a file two Symbols share an id in is withdrawn above.
        for (const [key, type] of result.declaredReceiverTypes) {
          this.#declaredReceiverTypes.set(key, type)
        }
        for (const key of result.importedReceivers) out.importedReceivers.add(key)
        for (const key of result.unboundHeads) out.unboundHeads.add(key)
        for (const key of result.localHeads) out.localHeads.add(key)
        for (const key of result.wrappedReferences) out.wrappedReferences.add(key)
        for (const [id, heritage] of result.classHeritages) this.#classHeritages.set(id, heritage)
        for (const [id, names] of result.declaredInterfaces) this.#declaredInterfaces.set(id, names)
        for (const [id, injected] of result.injections) this.#injections.set(id, injected)
        for (const [id, registered] of result.providers) this.#providers.set(id, registered)
        for (const [id, routes] of result.routeDeclarations) this.#routeDeclarations.set(id, routes)
        for (const [id, type] of result.valueTypes) this.#valueTypes.set(id, type)
        for (const [id, returns] of result.returnSources) this.#returnSources.set(id, returns)
        for (const [key, site] of result.receiverCalls) this.#receiverCalls.set(key, site)
        if (result.specifierPaths.length > 0) {
          out.specifierPaths.set(result.path, new Map(result.specifierPaths))
        }
        return
      }
      default:
        throw unhandled("file outcome", result satisfies never)
    }
  }
}

function onceOf(event: ExtractionEvent): string | undefined {
  return "once" in event ? event.once : undefined
}

function describeParseFailure(errors: readonly ParseError[]): string {
  const fatal = errors.find((error) => error.recoverable === false)
  if (fatal !== undefined) return `parse reported a non-recoverable error at ${quote(fatal)}`
  const first = errors[0]
  if (first === undefined) return "the language plugin returned no tree"
  return `the language plugin returned no tree; first error at ${quote(first)}`
}

function quote(error: ParseError): string {
  return `${error.line}:${error.column} — ${error.message}`
}

function describeIdFault(symbols: readonly IRSymbol[], path: string): FileFault | null {
  const here = new Map<string, IRSymbol>()
  for (const symbol of symbols) {
    const claimed = symbolIdFile(symbol.id)
    if (claimed !== null && claimed !== path) {
      return {
        code: "duplicate-symbol-id",
        message:
          `Symbol id "${symbol.id}" names ${claimed}, which is not this file. An id carries the ` +
          `file its Symbol was declared in, so the language plugin wrote a path that is not ` +
          `this file's`,
      }
    }
    const twin = here.get(symbol.id)
    if (twin !== undefined) {
      return {
        code: "duplicate-symbol-id",
        message:
          `two Symbols share the id "${symbol.id}" (lines ${twin.source.startLine} and ` +
          `${symbol.source.startLine}); the language plugin gave two declarations one qualified ` +
          `name, and nothing it reported separates them`,
      }
    }
    here.set(symbol.id, symbol)
  }
  return null
}

function unhandled(what: string, value: never): CoreError {
  return new CoreError(
    `Internal error: the scan does not handle the ${what} ${JSON.stringify(value)}\n${REPORT_BUG}`,
    { code: "scan-outcome-unhandled" },
  )
}

function outOfOrder(reached: string, expected: string): CoreError {
  return new CoreError(
    `Internal error: the scan's extraction reached ${reached} while waiting for ${expected}\n${REPORT_BUG}`,
    { code: "scan-extraction-out-of-order" },
  )
}
