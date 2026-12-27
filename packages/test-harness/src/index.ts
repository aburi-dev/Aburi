import { rm } from "node:fs/promises"
import { join } from "node:path"
import {
  CLASSIFY_TIMEOUT_MAX_MS,
  ruleViolation,
  type ScanInput,
  type ScanResult,
  scan,
  toDocumentPath,
} from "@aburi/core"
import { buildDiff, type GitRenameMap } from "@aburi/diff"
import { VocabRegistry } from "@aburi/plugin-registry"
import {
  type MemberRead,
  noopRegistry,
  readingMembersOf,
  recordingLogger,
  type ScratchWorkspace,
  symbolById,
} from "@aburi/test-support"
import {
  type BodyExtraction,
  type CallCandidate,
  type ClassifyContext,
  type Config,
  type Effect,
  type EffectPlugin,
  type FrameworkClassifyContext,
  type FrameworkPlugin,
  type IR,
  IR_SCHEMA_URL,
  type LanguagePlugin,
  type ParseResult,
  type Rule,
  type SymbolCandidate,
  type VocabRegistry as VocabLookup,
} from "@aburi/types"

export interface PluginLineup {
  languages?: readonly LanguagePlugin[]
  frameworks?: readonly FrameworkPlugin[]
  effects?: readonly EffectPlugin[]
}

/** The parts of `ScanInput` a suite occasionally sets beyond plugins and config. */
export type ScanExtras = Pick<
  ScanInput,
  "cache" | "components" | "logger" | "lspAnswers" | "lspServerFactory" | "workspacePackages"
>

/**
 * `scan` over `workspaceRoot` with `lineup`, every plugin's manifest registered first. Classification
 * gets the ceiling budget unless `config` sets one: on a slow CI runner the 50 ms default is
 * overrun by the first classification in a process, and `stats.effectClassifyTimeouts` lists it.
 */
export async function scanWith(
  workspaceRoot: string,
  lineup: PluginLineup,
  config: Config = {},
  extras: ScanExtras = {},
): Promise<ScanResult> {
  const languages = lineup.languages ?? []
  const frameworks = lineup.frameworks ?? []
  const effects = lineup.effects ?? []

  const registry = new VocabRegistry()
  for (const plugin of [...languages, ...frameworks, ...effects]) registry.register(plugin.manifest)

  return scan({
    workspaceRoot,
    config: {
      classifyTimeoutMs: CLASSIFY_TIMEOUT_MAX_MS,
      ...config,
    },
    languages,
    frameworks,
    effects,
    registry,
    ...extras,
  })
}

/** What a Symbol does itself, and the calls in it a plugin declined, as `target reason`. */
export interface EffectsRead {
  readonly effects: readonly Effect[]
  readonly declined: readonly string[]
}

/** Writes `files`, scans the workspace over `lineup` and reads what `symbolId` does. */
export async function readEffects(
  workspace: ScratchWorkspace,
  lineup: PluginLineup,
  files: Readonly<Record<string, readonly string[]>>,
  symbolId: string,
): Promise<EffectsRead> {
  await workspace.writeSources(files)
  const scanned = await scanWith(workspace.root, lineup)
  return {
    effects: symbolById(scanned, symbolId).effects.filter((effect) => effect.propagated !== true),
    declined: (scanned.ir.stats.declinedCalls ?? [])
      .filter((call) => call.symbolId === symbolId)
      .map(({ target, reason }) => `${target} ${reason}`),
  }
}

/** An effect on one line: its id and target, its evidence past the plugin's name, and the rest. */
export function effectLine({
  id,
  target,
  derivedBy = "",
  confidence,
  clauses = [],
}: Effect): string {
  const [, , ...evidence] = derivedBy.split(":")
  return [id, target, evidence.join(":"), confidence, ...clauses].join(" ")
}

/** The IR of a scan that warned about nothing, so a case cannot pass on a file it half read. */
export async function scanWithoutWarnings(
  workspaceRoot: string,
  lineup: PluginLineup,
  config: Config = {},
  extras: Omit<ScanExtras, "logger"> = {},
): Promise<IR> {
  const logger = recordingLogger()
  const { ir } = await scanWith(workspaceRoot, lineup, config, { ...extras, logger })
  refuseWarnings(logger.warnings)
  return ir
}

function refuseWarnings(warnings: readonly string[]): void {
  if (warnings.length > 0) throw new Error(`the scan warned:\n${warnings.join("\n")}`)
}

/** `buildDiff` between two IRs under the refs `base` and `head`. */
export function diffIRs(
  baseIR: IR,
  headIR: IR,
  gitRenames: GitRenameMap | null = null,
): ReturnType<typeof buildDiff> {
  return buildDiff({
    gitRenames,
    baseIR,
    headIR,
    base: { ref: "base", irSchema: IR_SCHEMA_URL },
    head: { ref: "head", irSchema: IR_SCHEMA_URL },
  })
}

export interface EditDiff {
  readonly base: ScanResult
  readonly head: ScanResult
  readonly diff: ReturnType<typeof buildDiff>
}

/** Scan with `before` at `file`, rewrite it to `after`, scan again, and diff the two scans. */
export async function diffOfEditWith(
  workspace: ScratchWorkspace,
  lineup: PluginLineup,
  file: string,
  before: string,
  after: string,
  extras: ScanExtras = {},
): Promise<EditDiff> {
  await workspace.writeSource(file, before)
  const base = await scanWith(workspace.root, lineup, {}, extras)
  await workspace.writeSource(file, after)
  const head = await scanWith(workspace.root, lineup, {}, extras)
  return { base, head, diff: diffIRs(base.ir, head.ir) }
}

/**
 * Scan with `source` at `from`, move the file to `to`, write `rewritten` over the moved workspace, scan
 * again, and diff as git reports a rename.
 */
export async function diffOfMoveWith(
  workspace: ScratchWorkspace,
  lineup: PluginLineup,
  from: string,
  to: string,
  source: string,
  rewritten: Readonly<Record<string, string>> = {},
): Promise<EditDiff> {
  await workspace.writeSource(from, source)
  const base = await scanWith(workspace.root, lineup)
  await rm(join(workspace.root, from))
  await workspace.writeSource(to, source)
  for (const [file, content] of Object.entries(rewritten))
    await workspace.writeSource(file, content)
  const head = await scanWith(workspace.root, lineup)
  return { base, head, diff: diffIRs(base.ir, head.ir, new Map([[from, to]])) }
}

/** `diffOfEditWith`, where neither scan may warn. */
export async function editWithoutWarnings(
  workspace: ScratchWorkspace,
  lineup: PluginLineup,
  file: string,
  before: string,
  after: string,
): Promise<EditDiff> {
  const logger = recordingLogger()
  const edit = await diffOfEditWith(workspace, lineup, file, before, after, { logger })
  refuseWarnings(logger.warnings)
  return edit
}

export interface ExtractedFile<TNode> {
  /** The context a framework plugin classifies these candidates in. */
  readonly ctx: FrameworkClassifyContext
  readonly candidates: SymbolCandidate<TNode>[]
}

/** One in-memory file through `language`'s parse and extraction, as the scan runs them. */
export async function extractFile<TTree, TNode>(
  language: LanguagePlugin<TTree, TNode>,
  path: string,
  content: string,
): Promise<ExtractedFile<TNode>> {
  const file = { path: toDocumentPath(path), content }
  const { tree, imports } = await language.parseFile(file)
  if (tree === null) throw new Error(`${language.manifest.name} could not parse ${path}`)
  const registry = new VocabRegistry()
  registry.register(language.manifest)
  const ctx: FrameworkClassifyContext = {
    file,
    registry,
    config: {},
    imports,
    component: null,
    nearestPackage: null,
    companions: new Map(),
  }
  return { ctx, candidates: language.extractSymbols(tree, ctx) }
}

/**
 * `walked`, the walk of the Symbol `symbol` names, or a failure naming the first of its rules the
 * schema refuses: a rule the scan would withdraw the file for fails every case that walks it,
 * whatever the case pins.
 */
export function wellFormedWalk(walked: BodyExtraction, symbol: string): BodyExtraction {
  for (const rule of walked.rules) {
    const violation = ruleViolation(rule)
    if (violation !== null) throw new Error(`${symbol}: walkBody wrote ${violation}`)
  }
  return walked
}

/** One language plugin's parse, extraction and walk over in-memory source, as a suite reads them. */
export interface LanguageFixtures<TTree, TNode> {
  /** The source parsed as the scan parses a file at `path`. */
  readonly parse: (source: string, path?: string) => Promise<ParseResult<TTree>>
  readonly symbolsOf: (source: string, path?: string) => Promise<SymbolCandidate<TNode>[]>
  /** The Symbol with this qualified name, or a failure naming the ones the source did produce. */
  readonly symbolNamed: (
    source: string,
    qname: string,
    path?: string,
  ) => Promise<SymbolCandidate<TNode>>
  /** What a walk of the Symbol with this qualified name found, exits read through `registry`. */
  readonly walkOf: (
    source: string,
    qname: string,
    registry?: VocabLookup,
  ) => Promise<BodyExtraction>
  readonly callsOf: (source: string, qname: string) => Promise<CallCandidate[]>
  readonly rulesOf: (source: string, qname: string) => Promise<Rule[]>
  /** The call whose target this is, or a failure naming the targets the walk did find. */
  readonly callTo: (source: string, qname: string, target: string) => Promise<CallCandidate>
}

/** `LanguageFixtures` over `language`, its source at `defaultPath` where a case names none. */
export function languageFixtures<TTree, TNode>(
  language: LanguagePlugin<TTree, TNode>,
  defaultPath: string,
): LanguageFixtures<TTree, TNode> {
  const symbolsOf = async (source: string, path = defaultPath) =>
    (await extractFile(language, path, source)).candidates
  const symbolNamed = async (source: string, qname: string, path = defaultPath) => {
    const symbols = await symbolsOf(source, path)
    const id = `${language.manifest.languageId}:${path}#${qname}`
    const found = symbols.find((symbol) => symbol.id === id)
    if (found === undefined) {
      throw new Error(`no Symbol ${qname}; have ${symbols.map((s) => s.id).join(", ")}`)
    }
    return found
  }
  const walkOf = async (source: string, qname: string, registry: VocabLookup = noopRegistry) => {
    const symbol = await symbolNamed(source, qname)
    const file = { path: toDocumentPath(defaultPath), content: source }
    return wellFormedWalk(language.walkBody(symbol, { file, registry, config: {}, symbol }), qname)
  }
  const callsOf = async (source: string, qname: string) => (await walkOf(source, qname)).calls
  return {
    parse: (source, path = defaultPath) =>
      language.parseFile({ path: toDocumentPath(path), content: source }),
    symbolsOf,
    symbolNamed,
    walkOf,
    callsOf,
    rulesOf: async (source, qname) => (await walkOf(source, qname)).rules,
    callTo: async (source, qname, target) => {
      const calls = await callsOf(source, qname)
      const found = calls.find((call) => call.target === target)
      if (found === undefined) {
        throw new Error(`no call to ${target}; have ${calls.map((c) => c.target).join(", ")}`)
      }
      return found
    },
  }
}

/** The parts of an effect classifier's inputs that are plain data. */
export interface ClassifyInputs {
  readonly call: CallCandidate
  readonly file: ClassifyContext["file"]
  readonly owner: ClassifyContext["owner"]
}

/** `classify` run once on `call` and `ctx`, with a copy of its inputs taken before and the inputs after. */
export function classifyInputsAround(
  classify: EffectPlugin["classify"],
  call: CallCandidate,
  ctx: ClassifyContext,
): { before: ClassifyInputs; after: ClassifyInputs } {
  const before = structuredClone({ call, file: ctx.file, owner: ctx.owner })
  classify(call, ctx)
  return { before, after: { call, file: ctx.file, owner: ctx.owner } }
}

/** `readingMembersOf` the syntax nodes of `language`, for the work `run` does on its trees. */
export async function readingNodes<TNode extends object, T>(
  language: LanguagePlugin<{ readonly rootNode: TNode }, TNode>,
  onRead: MemberRead<TNode>,
  run: () => Promise<T>,
): Promise<T> {
  const path = toDocumentPath(`empty${language.fileExtensions[0]}`)
  const { tree } = await language.parseFile({ path, content: "" })
  if (tree === null) throw new Error("the parse built no tree")
  return readingMembersOf(Object.getPrototypeOf(tree.rootNode) as TNode, onRead, run)
}

/** How many members `run` reads off the syntax nodes of `language`: all of them, or those `counted` takes. */
export async function nodeReads<TNode extends object>(
  language: LanguagePlugin<{ readonly rootNode: TNode }, TNode>,
  run: () => Promise<unknown>,
  counted: (member: string) => boolean = () => true,
): Promise<number> {
  let reads = 0
  const count = (_node: TNode, member: string) => {
    if (counted(member)) reads += 1
  }
  await readingNodes(language, count, run)
  return reads
}

const FEW_DECLARATIONS = 10
const MANY_DECLARATIONS = 400

/**
 * How many times more `framework` reads for each of many declarations of a file than for each of a
 * few, given the file's source for a count of them: about 1 where it reads the module once for them
 * all, and about 40 where it reads the module again for each. A limit of 2 takes neither for the other.
 */
export async function classificationGrowth<TNode>(
  language: LanguagePlugin<unknown, TNode>,
  framework: FrameworkPlugin,
  path: string,
  sourceOf: (count: number) => string,
): Promise<number> {
  const readsPerDeclaration = async (count: number): Promise<number> =>
    (await classificationReads(language, framework, path, sourceOf(count))) / count
  return (
    (await readsPerDeclaration(MANY_DECLARATIONS)) / (await readsPerDeclaration(FEW_DECLARATIONS))
  )
}

/**
 * How much `framework` reads off syntax nodes to classify every Symbol of `source`: a text or a list
 * of nodes by its length, anything else as one. It counts work, where a clock would measure the
 * machine as well.
 */
async function classificationReads<TNode>(
  language: LanguagePlugin<unknown, TNode>,
  framework: FrameworkPlugin,
  path: string,
  source: string,
): Promise<number> {
  const { ctx, candidates } = await extractFile(language, path, source)
  const [first] = candidates
  if (first === undefined) throw new Error(`${path} declares no Symbol`)
  let reads = 0
  let classified = 0
  await readingMembersOf(
    Object.getPrototypeOf(first.fullNode) as object,
    (_node, _member, value) => {
      reads += typeof value === "string" || Array.isArray(value) ? Math.max(value.length, 1) : 1
    },
    async () => {
      for (const candidate of candidates) {
        if (framework.classifySymbol(candidate, ctx) !== null) classified += 1
      }
    },
  )
  if (classified === 0)
    throw new Error(`${framework.manifest.name} classified no Symbol of ${path}`)
  return reads
}
