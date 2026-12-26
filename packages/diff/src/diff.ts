import {
  compareCodeUnit,
  reconstructCallEdgesFromIR,
  reconstructRequestEdgesFromIR,
  type SerializeOptions,
  serializeCanonical,
  writeCanonical,
} from "@aburi/core"
import {
  type DeclinedCallsDelta,
  DIFF_SCHEMA_URL,
  type DiffResult,
  type DiffSkippedFile,
  type IR,
  type IRRef,
  type IRSymbol,
  type Logger,
  type ModuleDirectiveChange,
  type NotComparedFile,
  type PartlyReadChange,
  representativeSymbol,
  type SliceRecord,
  type Summary,
  type SymbolChange,
  type SymbolDelta,
  type SymbolId,
  type SymbolMoved,
  type SymbolRemoved,
  type SymbolUnknown,
} from "@aburi/types"
import {
  type AbsentSide,
  dependencySideView,
  diffComponents,
  diffDependencies,
  type LossSides,
  lostCounterpart,
  lostCounterparts,
  renameDirections,
} from "./components"
import { diffDeclinedCalls } from "./declined"
import { computeSymbolDelta, type DeltaOptions, type HeadIds, lineFuzzOf } from "./delta"
import { assertDiffable, ensureSchemasAgree } from "./input-gate"
import {
  type GitRenameMap,
  matchStageDroppedWeak,
  matchStageGitRename,
  matchStageId,
  matchStageLogicFingerprint,
  matchStageNameSignature,
  matchStageServedRoutes,
  nameSignatureThreshold,
  type SymbolPair,
  survivorsOf,
} from "./match"
import { moduleDirectiveChanges } from "./module-directives"
import { partlyReadChanges } from "./partly-read"
import { diffPublicNames } from "./public-names"
import { renameReader } from "./renames/explain"
import { computeSlices } from "./slice"
import { classifyStatus, componentChanged, dropDirection } from "./status"

interface AlwaysEmittedCounters {
  unknown: number
  depsUnknown: number
  removedDuplicates: number
}

export interface DiffInput {
  baseIR: IR
  headIR: IR
  base: IRRef
  head: IRRef
  generator?: { name: string; version: string }
  gitRenames?: GitRenameMap | null
  delta?: DeltaOptions
  /** The score stage 4 holds every pair to, from 0 to 1 in hundredths; null keeps the automatic one. */
  nameSignatureThreshold?: number | null
  logger?: Logger
}

const DEFAULT_GENERATOR = { name: "aburi", version: "0.0.0" }

export function buildDiff(input: DiffInput): DiffResult & {
  declinedCalls: DeclinedCallsDelta
  notCompared: NotComparedFile[]
  partlyRead: PartlyReadChange[]
  moduleDirectives: ModuleDirectiveChange[]
  slices: SliceRecord[]
  summary: Summary & AlwaysEmittedCounters
} {
  assertDiffable(input.baseIR, "baseIR")
  assertDiffable(input.headIR, "headIR")
  ensureSchemasAgree(input.baseIR, input.headIR)
  const configuredThreshold = input.nameSignatureThreshold ?? null
  const threshold =
    configuredThreshold === null ? null : nameSignatureThreshold(configuredThreshold)
  const deltaOptions: DeltaOptions = { lineFuzz: lineFuzzOf(input.delta ?? {}) }
  const stage1 = matchStageId(input.baseIR.symbols, input.headIR.symbols)
  const stage2 = matchStageGitRename(
    stage1.remainingBase,
    stage1.remainingHead,
    input.gitRenames ?? null,
  )
  const stageServedRoutes = matchStageServedRoutes(
    stage2.remainingBase,
    stage2.remainingHead,
    input.gitRenames ?? null,
  )
  const stage3 = matchStageLogicFingerprint(
    stageServedRoutes.remainingBase,
    stageServedRoutes.remainingHead,
  )
  const stage4 = matchStageNameSignature(stage3.remainingBase, stage3.remainingHead, {
    paired: [...stage1.matched, ...stage2.matched, ...stageServedRoutes.matched, ...stage3.matched],
    threshold,
    ...(input.logger === undefined ? {} : { logger: input.logger }),
  })
  const stageDroppedWeak = matchStageDroppedWeak(stage4.remainingBase, stage4.remainingHead)

  const pairs: SymbolPair[] = [
    ...stage1.matched,
    ...stage2.matched,
    ...stageServedRoutes.matched,
    ...stage3.matched,
    ...stage4.matched,
    ...stageDroppedWeak.matched,
  ]

  const summary: Summary & AlwaysEmittedCounters = {
    unknown: 0,
    depsUnknown: 0,
    removedDuplicates: 0,
    added: 0,
    removed: 0,
    moved: 0,
    movedChanged: 0,
    changed: 0,
    droppedToggled: 0,
    unchanged: 0,
    droppedAdded: 0,
    droppedRemoved: 0,
    componentsAdded: 0,
    componentsRemoved: 0,
    componentsChanged: 0,
    depsAdded: 0,
    depsRemoved: 0,
  }
  let unknown = 0

  const headIds: HeadIds = new Map(pairs.map(({ base, head }) => [base.id, head.id]))
  const renames = renameReader(input.baseIR.symbols, input.headIR.symbols, pairs)
  const deltaOf = (pair: SymbolPair): SymbolDelta => {
    const delta = computeSymbolDelta(
      pair.base,
      pair.head,
      deltaOptions,
      headIds,
      renames.targetRenamer(pair),
    )
    return { ...delta, logicRenames: renames.logicRenames(pair) }
  }

  const symbols: SymbolChange[] = []
  for (const pair of pairs) {
    const status = classifyStatus(pair.base, pair.head)
    if (status === "unchanged") {
      summary.unchanged++
      continue
    }
    if (status === "dropped-toggled") {
      summary.droppedToggled++
      symbols.push({
        status: "dropped-toggled",
        before: pair.base,
        after: pair.head,
        direction: dropDirection(pair.head),
      })
      continue
    }
    if (status === "moved") {
      summary.moved++
      symbols.push({
        status: "moved",
        before: pair.base,
        after: pair.head,
        ...matchedBy(pair),
        componentChanged: componentChanged(pair.base, pair.head),
      })
      continue
    }
    if (status === "changed") {
      summary.changed++
      symbols.push({
        status: "changed",
        before: pair.base,
        after: pair.head,
        delta: deltaOf(pair),
      })
      continue
    }
    summary.movedChanged++
    symbols.push({
      status: "moved+changed",
      before: pair.base,
      after: pair.head,
      ...matchedBy(pair),
      delta: deltaOf(pair),
    })
  }

  const sides: LossSides = {
    base: dependencySideView(input.baseIR),
    head: dependencySideView(input.headIR),
    renames: renameDirections(input.gitRenames ?? null),
  }

  for (const headSymbol of stageDroppedWeak.remainingHead) {
    if (headSymbol.dropped) {
      summary.droppedAdded++
      continue
    }
    const lost = lostCounterpart(headSymbol.source.file, "base", sides)
    if (lost !== undefined) {
      unknown++
      symbols.push(unknownSymbol(headSymbol, "base", lost))
      continue
    }
    summary.added++
    symbols.push({ status: "added", symbol: headSymbol })
  }
  const removed: IRSymbol[] = []
  for (const baseSymbol of stageDroppedWeak.remainingBase) {
    if (baseSymbol.dropped) {
      summary.droppedRemoved++
      continue
    }
    const lost = lostCounterpart(baseSymbol.source.file, "head", sides)
    if (lost !== undefined) {
      unknown++
      symbols.push(unknownSymbol(baseSymbol, "head", lost))
      continue
    }
    removed.push(baseSymbol)
  }
  const survivors = survivorsOf(removed, input.headIR.symbols)
  for (const baseSymbol of removed) {
    const duplicateOf = survivors.get(baseSymbol.id) ?? null
    summary.removed++
    if (duplicateOf !== null) summary.removedDuplicates++
    symbols.push(removedSymbol(baseSymbol, duplicateOf))
  }

  const symbolsById = {
    base: new Map(input.baseIR.symbols.map((symbol) => [symbol.id, symbol])),
    head: new Map(input.headIR.symbols.map((symbol) => [symbol.id, symbol])),
  }
  const components = diffComponents(
    input.baseIR.components,
    input.headIR.components,
    (base, head) => diffPublicNames(base, head, { headIds, sides, symbols: symbolsById }),
  )
  summary.componentsAdded = components.added.length
  summary.componentsRemoved = components.removed.length
  summary.componentsChanged = components.changed.length

  const dependencies = diffDependencies(
    input.baseIR.dependencies,
    input.headIR.dependencies,
    sides,
    headIds,
  )
  summary.depsAdded = dependencies.added.length
  summary.depsRemoved = dependencies.removed.length
  summary.depsUnknown = dependencies.unknown.length
  summary.unknown = unknown

  symbols.sort(compareSymbolChange)

  const slices = computeSlices({
    changes: symbols,
    baseCallEdges: reconstructCallEdgesFromIR(input.baseIR),
    headCallEdges: reconstructCallEdgesFromIR(input.headIR),
    baseRequestEdges: reconstructRequestEdgesFromIR(input.baseIR),
    headRequestEdges: reconstructRequestEdgesFromIR(input.headIR),
  })

  return {
    $schema: DIFF_SCHEMA_URL,
    generator: input.generator ?? DEFAULT_GENERATOR,
    ...(configuredThreshold === null
      ? {}
      : { matching: { nameSignatureThreshold: configuredThreshold } }),
    base: input.base,
    head: input.head,
    summary,
    symbols,
    components,
    dependencies,
    slices,
    notCompared: filesNeitherSideRead(sides),
    partlyRead: partlyReadChanges(input.baseIR, input.headIR, sides),
    moduleDirectives: moduleDirectiveChanges(input.baseIR, input.headIR, pairs, sides),
    declinedCalls: diffDeclinedCalls(input.baseIR, input.headIR, sides, headIds),
  }
}

function matchedBy({
  rationale,
  throughMembers,
  throughRoutes,
}: SymbolPair): Pick<SymbolMoved, "rationale" | "throughMembers" | "throughRoutes"> {
  return {
    rationale,
    ...(throughMembers === undefined ? {} : { throughMembers }),
    ...(throughRoutes === undefined ? {} : { throughRoutes }),
  }
}

function removedSymbol(symbol: IRSymbol, duplicateOf: SymbolId | null): SymbolRemoved {
  return { status: "removed", symbol, duplicateOf }
}

function unknownSymbol(
  symbol: IRSymbol,
  absentFrom: AbsentSide,
  lost: DiffSkippedFile,
): SymbolUnknown {
  return {
    status: "unknown",
    symbol,
    absentFrom,
    reason: lost.reason,
    ...(lost.path === symbol.source.file ? {} : { lostPath: lost.path }),
  }
}

function filesNeitherSideRead(sides: LossSides): NotComparedFile[] {
  const both: NotComparedFile[] = []
  for (const [basePath, baseReason] of sides.base.lostFiles) {
    for (const lost of lostCounterparts(basePath, "head", sides)) {
      both.push({
        path: lost.path,
        ...(lost.path === basePath ? {} : { basePath }),
        baseReason,
        headReason: lost.reason,
      })
    }
  }
  return both.sort(compareNotCompared)
}

const compareNotCompared = (a: NotComparedFile, b: NotComparedFile): number =>
  compareCodeUnit(a.path, b.path) || compareCodeUnit(a.basePath ?? a.path, b.basePath ?? b.path)

function compareSymbolChange(a: SymbolChange, b: SymbolChange): number {
  return (
    compareCodeUnit(a.status, b.status) ||
    compareCodeUnit(representativeSymbol(a).id, representativeSymbol(b).id)
  )
}

/**
 * The diff's canonical text: returned whole, or handed to `write` front to back in chunks, as
 * `writeCanonical` hands them over, so a caller can write a diff it never holds as text.
 */
export function writeCanonicalDiff(diff: DiffResult, options?: SerializeOptions): string
export function writeCanonicalDiff(
  diff: DiffResult,
  write: (chunk: string) => void,
  options?: SerializeOptions,
): void
export function writeCanonicalDiff(
  diff: DiffResult,
  writeOrOptions: ((chunk: string) => void) | SerializeOptions = {},
  options: SerializeOptions = {},
): string | undefined {
  if (typeof writeOrOptions !== "function") return serializeCanonical(diff, writeOrOptions)
  writeCanonical(diff, writeOrOptions, options)
  return undefined
}
