import {
  type ChangedSourceOf,
  changesPublicApi,
  type DeclinedCallChange,
  type DiffResult,
  isSymbolChangeStatus,
  publicNameChanges,
  representativeSymbol,
  type SliceId,
  type SliceRecord,
  SYMBOL_CHANGE_STATUSES,
  type SymbolChange,
  type SymbolChangeStatus,
  type SymbolMovedChanged,
} from "@aburi/types"
import { counted, inlineCode, joinWithAnd } from "../format"

export {
  type ProjectDiffAnnotationsOptions,
  projectDiffAnnotations,
} from "./annotations"

import { renderComponentChanges } from "./component-changes"
import { renderDeclinedCalls } from "./declined-calls"
import { NO_SOURCE } from "./delta"
import { renderDependencyChanges } from "./dependency-changes"
import { calleeNotesOf } from "./diff-block"
import {
  type EntryContext,
  renderAdded,
  renderChangedList,
  renderDroppedToggled,
  renderMoved,
  renderNotCompared,
  renderPartlyRead,
  renderRelocated,
  renderRemoved,
  renderRenamedOnly,
  renderTypeChangeList,
  renderUnknown,
} from "./entries"
import { filterDependencies, splitDependencies } from "./folded-dependencies"
import { renderGeneratedFiles } from "./generated-files"
import { type SectionNames, sectionNames } from "./headings"
import { type CallGraph, headIdsOf, impactIndex, typeImpactIndex } from "./impact"
import { internalEntries } from "./internal-api"
import { splitListedCalls } from "./listed-calls"
import { makeLocator, type SourceUrl } from "./locations"
import { indexModuleDirectives, renderModuleDirectives } from "./module-directives"
import {
  confidenceRow,
  indexChanged,
  indexConfidence,
  indexMoved,
  indexRemoved,
  indexSymbols,
  indexUnknown,
  movedRow,
  writtenElsewhere,
} from "./names-only"
import { byOrigin } from "./origin"
import { renderOtherCode } from "./other-code"
import { renderOverview } from "./overview"
import { withOwnCalls } from "./own-calls"
import { indexPackageExports, renderPackageExports } from "./package-exports"
import { type Buckets, type ChangedEntry, partition } from "./partition"
import { diffSideName } from "./side-name"
import {
  assemble,
  foldedSection,
  partlyFoldedSection,
  plainSection,
  relyingSection,
  type Section,
  yieldingSection,
} from "./size-cap"
import { sliceNamer } from "./slice-names"
import { renderSliceView, sliceTitles } from "./slice-view"
import { renderTestFiles } from "./test-files"

export interface ProjectDiffOptions {
  /** The head revision's call graph; absent, no entry says who calls it. */
  readonly head?: CallGraph
  readonly maxBytes?: number
  readonly fullReportLocation?: string
  /** The statuses whose Symbol changes the report lists; absent, every one. */
  readonly statuses?: readonly SymbolChangeStatus[]
  /** Where a location links to; absent, locations are plain text. */
  readonly sourceUrl?: SourceUrl
  /** `false` names each section in words alone, without its emoji. */
  readonly emoji?: boolean
  /**
   * What the two texts say changed inside a Symbol, for the edits nothing extracted says; absent,
   * or null for an entry, those edits are only said to be there.
   */
  readonly changedSource?: ChangedSourceOf
}

export function projectDiff(given: DiffResult, options: ProjectDiffOptions = {}): string {
  const diff = { ...given, symbols: withOwnCalls(given.symbols) }
  const { maxBytes, fullReportLocation, sourceUrl } = options
  if (maxBytes !== undefined && (!Number.isInteger(maxBytes) || maxBytes <= 0)) {
    throw new RangeError(
      `projectDiff: maxBytes must be a positive integer (got ${String(maxBytes)}).`,
    )
  }
  if (fullReportLocation !== undefined && /[\r\n]/.test(fullReportLocation)) {
    throw new RangeError(
      "projectDiff: fullReportLocation must not contain a line break; it is set inside a one-line note.",
    )
  }
  if (sourceUrl === undefined || maxBytes === undefined) {
    return renderDiff(diff, options, { maxBytes, sourceUrl, linksLeftOut: false })
  }
  // A link says nothing its text does not, so the links go before anything a reader would miss.
  const linked = renderDiff(diff, options, { maxBytes: undefined, sourceUrl, linksLeftOut: false })
  if (Buffer.byteLength(linked, "utf8") <= maxBytes) return linked
  // A `sourceUrl` that answers null for every location leaves no link for the note to account for.
  const plain = renderDiff(diff, options, {
    maxBytes: undefined,
    sourceUrl: undefined,
    linksLeftOut: false,
  })
  return renderDiff(diff, options, {
    maxBytes,
    sourceUrl: undefined,
    linksLeftOut: plain !== linked,
  })
}

/** What one rendering is held to: its size cap, its links, and whether links gave way to the cap. */
interface Rendering {
  readonly maxBytes: number | undefined
  readonly sourceUrl: SourceUrl | undefined
  readonly linksLeftOut: boolean
}

/** The size cap and the links are the rendering's, which can differ from what the caller asked. */
type RenderOptions = Omit<ProjectDiffOptions, "maxBytes" | "sourceUrl">

function renderDiff(diff: DiffResult, options: RenderOptions, rendering: Rendering): string {
  const listed = listedChanges(diff.symbols, options.statuses)
  const every = byOrigin(diff.symbols)
  const shown = byOrigin(listed)
  const kept = new Set(listed)
  const leftOut = diff.symbols.filter((change) => !kept.has(change))
  const filtered = filterDependencies(diff.dependencies, leftOut)
  const fromGenerated = splitDependencies(filtered.kept, shown.generated)
  const fromTests = splitDependencies(fromGenerated.kept, shown.test)
  const heading = [
    `# Aburi diff: ${diffSideName(diff.base, titleRef)}..${diffSideName(diff.head, titleRef)}`,
    "",
    `**Summary**: ${summaryLine(diff, every.test.length, every.generated.length)}`,
    "",
    ...configNote(diff),
    ...matchingNote(diff),
    ...filterNote(options.statuses, leftOut.length, filtered.omitted),
  ]
  const sourceOf = options.changedSource ?? NO_SOURCE
  const buckets = partition(shown.authored, internalEntries(options.head), sourceOf)
  const calls = splitListedCalls(fromTests.kept, buckets)
  const impactOf =
    options.head === undefined ? null : impactIndex(options.head, headIdsOf(diff.symbols))
  const typeImpactOf = options.head === undefined ? null : typeImpactIndex(options.head)
  const locate = makeLocator(rendering.sourceUrl ?? null)
  const names = sectionNames(options.emoji ?? true)
  const context: EntryContext = {
    notes: calleeNotesOf(diff.symbols, sourceOf),
    impactOf,
    typeImpactOf,
    sourceOf,
    locate,
  }
  const moves = movedChangedPlacement(buckets, names)
  const relocated = buckets.moved.filter((entry) => entry.componentChanged === true)
  const movedWithin = buckets.moved.filter((entry) => entry.componentChanged !== true)
  const otherCode = renderOtherCode(buckets.otherCode, context, names)
  const slices = drawnSlices(diff, shown.authored, buckets.shapeOnly)
  // The sections whose entries write the calls Dependency changes leaves out.
  const entries = {
    api: plainSection(
      names.title("api"),
      renderChangedList(buckets.apiChanged, context),
      indexChanged(buckets.apiChanged, locate),
    ),
    logic: plainSection(
      names.title("logic"),
      renderChangedList(buckets.logicOnly, context),
      indexChanged(buckets.logicOnly, locate),
    ),
    internalApi: plainSection(
      names.title("internalApi"),
      renderChangedList(buckets.internalApi, context),
      indexChanged(buckets.internalApi, locate),
    ),
    added: plainSection(
      names.title("added"),
      renderAdded(buckets.added, context),
      indexSymbols(buckets.added, locate),
    ),
    removed: plainSection(
      names.title("removed"),
      renderRemoved(buckets.removed, context),
      indexRemoved(buckets.removed, locate),
    ),
    movedChanged: plainSection(
      names.title("movedChanged"),
      [
        ...renderChangedList(moves.inFull, context),
        ...writtenElsewhere(
          moves.elsewhere.map(({ entry, section }) => ({ row: movedRow(entry, locate), section })),
        ),
      ],
      indexMoved(buckets.movedChanged, locate),
    ),
    confidence: plainSection(
      names.title("confidence"),
      [
        ...renderChangedList(
          buckets.confidenceOnly.filter((entry) => entry.status === "changed"),
          context,
        ),
        ...writtenElsewhere(
          buckets.confidenceOnly
            .filter((entry) => entry.status === "moved+changed")
            .map((entry) => ({
              row: confidenceRow(entry, locate),
              section: names.title("movedChanged"),
            })),
        ),
      ],
      indexConfidence(buckets.confidenceOnly, locate),
    ),
    otherCode: partlyFoldedSection(
      names.title("otherCode"),
      otherCode.open,
      otherCode.folded,
      otherCode.summary,
      otherCode.names,
    ),
  }
  const sections = [
    yieldingSection(names.title("overview"), renderOverview(buckets, impactOf, locate, names)),
    entries.api,
    plainSection(names.title("exports"), renderPackageExports(diff), indexPackageExports(diff)),
    plainSection(
      names.title("directives"),
      renderModuleDirectives(diff.moduleDirectives ?? []),
      indexModuleDirectives(diff.moduleDirectives ?? []),
    ),
    entries.logic,
    foldedSection(
      names.title("types"),
      renderTypeChangeList(buckets.shapeOnly, context),
      `${counted(buckets.shapeOnly.length, "type", "types")} (members added, removed or edited)`,
      indexChanged(buckets.shapeOnly, locate),
    ),
    entries.internalApi,
    plainSection(
      names.title("slices"),
      renderSliceView(
        slices,
        diff.symbols,
        sourceOf,
        locate,
        sliceNamer(diff.symbols, options.head, impactOf),
      ),
    ),
    entries.added,
    entries.removed,
    plainSection(
      names.title("declinedCalls"),
      renderDeclinedCalls(
        listedDeclines(diff, [...leftOut, ...every.test, ...every.generated]),
        locate,
      ),
    ),
    plainSection(
      names.title("unknown"),
      renderUnknown(buckets.unknown, locate),
      indexUnknown(buckets.unknown, locate),
    ),
    plainSection(names.title("notCompared"), renderNotCompared(diff.notCompared ?? [])),
    plainSection(names.title("partlyRead"), renderPartlyRead(diff.partlyRead ?? [], locate)),
    entries.movedChanged,
    partlyFoldedSection(
      names.title("moved"),
      renderRelocated(relocated, locate),
      renderMoved(movedWithin, locate),
      `${movedWithin.length} moved (no semantic change)`,
    ),
    plainSection(names.title("components"), renderComponentChanges(diff)),
    entries.otherCode,
    relyingSection(
      names.title("dependencies"),
      renderDependencyChanges(calls.unlisted, calls.listed),
      Object.values(entries),
      renderDependencyChanges(calls.unlisted, calls.listed, "shortened"),
    ),
    foldedSection(
      names.title("dropped"),
      renderDroppedToggled(buckets.droppedToggled),
      counted(buckets.droppedToggled.length, "entry", "entries"),
    ),
    entries.confidence,
    foldedSection(
      names.title("renamedOnly"),
      renderRenamedOnly(buckets.renamedOnly, locate),
      `${counted(buckets.renamedOnly.length, "symbol", "symbols")} (logic changed only by a rename)`,
    ),
    foldedSection(
      names.title("tests"),
      renderTestFiles(shown.test, fromTests.folded, locate),
      counted(shown.test.length, "symbol in a test file", "symbols in test files"),
    ),
    plainSection(
      names.title("generated"),
      renderGeneratedFiles(shown.generated, fromGenerated.folded, names),
    ),
  ].filter((entry): entry is Section => entry !== null)

  return assemble(heading, sections, {
    maxBytes: rendering.maxBytes,
    fullReportLocation: options.fullReportLocation,
    linksLeftOut: rendering.linksLeftOut,
  })
}

/** The head's new declined calls but those made by a Symbol of `unlisted`. */
function listedDeclines(diff: DiffResult, unlisted: readonly SymbolChange[]): DeclinedCallChange[] {
  const hidden = new Set<string>(unlisted.map((change) => representativeSymbol(change).id))
  return (diff.declinedCalls?.added ?? []).filter(({ call }) => !hidden.has(call.symbolId))
}

/**
 * A moved pair whose API, logic or members changed is written in full in that section, which the
 * size cap keeps longer; Moved + Changed writes the rest in full, and names these.
 */
function movedChangedPlacement(
  buckets: Buckets,
  names: SectionNames,
): {
  readonly inFull: readonly SymbolMovedChanged[]
  readonly elsewhere: readonly { readonly entry: SymbolMovedChanged; readonly section: string }[]
} {
  const sectionOf = new Map<ChangedEntry, string>([
    ...buckets.apiChanged.map((entry) => [entry, names.title("api")] as const),
    ...buckets.logicOnly.map((entry) => [entry, names.title("logic")] as const),
    ...buckets.shapeOnly.map((entry) => [entry, names.title("types")] as const),
    ...buckets.internalApi.map((entry) => [entry, names.title("internalApi")] as const),
  ])
  const inFull: SymbolMovedChanged[] = []
  const elsewhere: { entry: SymbolMovedChanged; section: string }[] = []
  for (const entry of buckets.movedChanged) {
    const section = sectionOf.get(entry)
    if (section === undefined) inFull.push(entry)
    else elsewhere.push({ entry, section })
  }
  return { inFull, elsewhere }
}

/**
 * The heading the report's Slice View writes for each Slice it heads, without the member count; a
 * Slice of one member is listed under "Standalone changes", and one the report leaves out has none.
 */
export function projectSliceTitles(
  diff: DiffResult,
  options: Pick<ProjectDiffOptions, "head"> = {},
): ReadonlyMap<SliceId, string> {
  const shown = byOrigin(diff.symbols)
  const impactOf =
    options.head === undefined ? null : impactIndex(options.head, headIdsOf(diff.symbols))
  return sliceTitles(
    drawnSlices(
      diff,
      shown.authored,
      partition(shown.authored, internalEntries(options.head)).shapeOnly,
    ),
    diff.symbols,
    sliceNamer(diff.symbols, options.head, impactOf),
  )
}

/** The Slices the Slice View draws: those with a member the report lists elsewhere than Type changes. */
function drawnSlices(
  diff: DiffResult,
  listed: readonly SymbolChange[],
  typeChanges: readonly SymbolChange[],
): SliceRecord[] {
  const listedAuthored = new Set(listed)
  // Type changes lists a pair whose only change is its members; a Slice of nothing else repeats it.
  const membersOnly = new Set<SymbolChange>(typeChanges)
  const unsliced = new Set(
    diff.symbols
      .filter((change) => !listedAuthored.has(change) || membersOnly.has(change))
      .map((change) => representativeSymbol(change).id),
  )
  // A Slice with no members, or with one no change names, is left for the Slice View to refuse.
  return (diff.slices ?? []).filter(
    ({ members }) => members.length === 0 || members.some((id) => !unsliced.has(id)),
  )
}

function listedChanges(
  symbols: readonly SymbolChange[],
  statuses: readonly SymbolChangeStatus[] | undefined,
): readonly SymbolChange[] {
  if (statuses === undefined) return symbols
  if (statuses.length === 0) {
    throw new RangeError(
      "projectDiff: statuses must name at least one status; a report filtered to nothing reads as a diff that found nothing.",
    )
  }
  const unknown = statuses.filter((status) => !isSymbolChangeStatus(status))
  if (unknown.length > 0) {
    throw new RangeError(
      `projectDiff: ${unknown.map((status) => JSON.stringify(status)).join(", ")} is no Symbol change status (expected ${SYMBOL_CHANGE_STATUSES.join(", ")}).`,
    )
  }
  const kept = new Set(statuses)
  return symbols.filter((change) => kept.has(change.status))
}

function configNote(diff: DiffResult): string[] {
  const { base, head } = diff
  if (base.config === undefined && head.config === undefined) return []
  const configOf = (config: string | undefined) =>
    config === undefined ? "no config file" : inlineCode(config)
  return [
    `> ℹ **The two sides were scanned with different configs**: the base with ${configOf(base.config)}, the head with ${configOf(head.config)}. A change below may come from the config rather than the code.`,
    "",
  ]
}

function matchingNote(diff: DiffResult): string[] {
  const threshold = diff.matching?.nameSignatureThreshold
  if (threshold === undefined) return []
  return [
    `> ℹ **Renames were paired at a name-and-signature threshold of ${threshold}**, set by \`diff.nameSignatureThreshold\` in place of the automatic one.`,
    "",
  ]
}

function filterNote(
  statuses: readonly SymbolChangeStatus[] | undefined,
  leftOut: number,
  edges: number,
): string[] {
  if (statuses === undefined || leftOut === 0) return []
  const names = SYMBOL_CHANGE_STATUSES.filter((status) => statuses.includes(status)).map(inlineCode)
  const listed = joinWithAnd(names)
  const changes = counted(leftOut, "other Symbol change", "other Symbol changes")
  const omitted =
    edges === 0
      ? `${changes} ${leftOut === 1 ? "is" : "are"} left out of this report; the Summary counts ${leftOut === 1 ? "it" : "them"}.`
      : `${changes} and ${counted(edges, "dependency change", "dependency changes")} ${leftOut === 1 ? "it makes" : "they make"} are left out of this report; the Summary counts the Symbol ${leftOut === 1 ? "change" : "changes"}.`
  return [`> ℹ **Only ${listed} changes are listed.** ${omitted}`, ""]
}

export function projectDiffSummaryLine(diff: DiffResult): string {
  const summary = diff.summary
  return withUncounted(
    `+${summary.added} -${summary.removed} ~${summary.changed} ↔${summary.moved} ⤴${summary.movedChanged}`,
    diff,
  )
}

/** Hex admits no Markdown, and GitHub links a bare commit SHA, which it does not inside a span. */
const COMMIT_SHA = /^[0-9a-f]{7,40}$/

function titleRef(ref: string): string {
  return COMMIT_SHA.test(ref) ? ref : inlineCode(ref)
}

function summaryLine(diff: DiffResult, inTests: number, inGenerated: number): string {
  const summary = diff.summary
  const duplicates = summary.removedDuplicates ?? 0
  const removed =
    duplicates === 0 ? "removed" : `removed (${counted(duplicates, "duplicate", "duplicates")})`
  const line = withUncounted(
    `+${summary.added} added · -${summary.removed} ${removed} · ~${summary.changed} changed · ${summary.moved} moved · ${summary.movedChanged} moved+changed`,
    diff,
  )
  const tests = inTests === 0 ? "" : ` · ${inTests} in test files`
  const generated = inGenerated === 0 ? "" : ` · ${inGenerated} in generated files`
  return `${line}${tests}${generated}`
}

/** What neither the counts of Symbol changes nor a section's absence would say. */
function withUncounted(line: string, diff: DiffResult): string {
  const unknown = diff.summary.unknown ?? 0
  const exported = publicNameChanges(diff).filter(({ change }) => changesPublicApi(change)).length
  const modules = diff.moduleDirectives?.length ?? 0
  return [
    line,
    ...(unknown === 0 ? [] : [`?${unknown} unknown`]),
    ...(exported === 0
      ? []
      : [`${counted(exported, "package export", "package exports")} changed`]),
    ...(modules === 0
      ? []
      : [`${counted(modules, "module's directives", "modules' directives")} changed`]),
  ].join(" · ")
}
