import {
  type DiffResult,
  isSymbolChangeStatus,
  representativeSymbol,
  SYMBOL_CHANGE_STATUSES,
  type SymbolChange,
  type SymbolChangeStatus,
} from "@aburi/types"
import { counted, inlineCode } from "../format"
import { renderComponentChanges } from "./component-changes"
import { renderDependencyChanges } from "./dependency-changes"
import { calleeNotesOf } from "./diff-block"
import {
  renderAdded,
  renderChangedList,
  renderDroppedToggled,
  renderMoved,
  renderMovedChanged,
  renderNotCompared,
  renderRemoved,
  renderSyntaxOnly,
  renderUnknown,
} from "./entries"
import { splitDependencies } from "./folded-dependencies"
import { renderGeneratedFiles } from "./generated-files"
import { type CallGraph, impactIndex } from "./impact"
import { splitListedCalls } from "./listed-calls"
import {
  indexChanged,
  indexConfidence,
  indexMoved,
  indexRemoved,
  indexSymbols,
  indexUnknown,
} from "./names-only"
import { byOrigin } from "./origin"
import { renderOverview } from "./overview"
import { partition } from "./partition"
import {
  assemble,
  foldedSection,
  plainSection,
  relyingSection,
  type Section,
  yieldingSection,
} from "./size-cap"
import { renderSliceView } from "./slice-view"
import { renderTestFiles } from "./test-files"

export interface ProjectDiffOptions {
  /** The head revision's call graph; absent, no entry says who calls it. */
  readonly head?: CallGraph
  readonly maxBytes?: number
  readonly fullReportLocation?: string
  /** The statuses whose Symbol changes the report lists; absent, every one. */
  readonly statuses?: readonly SymbolChangeStatus[]
}

export function projectDiff(diff: DiffResult, options: ProjectDiffOptions = {}): string {
  const { maxBytes, fullReportLocation } = options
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
  const listed = listedChanges(diff.symbols, options.statuses)
  const every = byOrigin(diff.symbols)
  const shown = byOrigin(listed)
  const fromGenerated = splitDependencies(diff.dependencies, every.generated, shown.generated)
  const fromTests = splitDependencies(fromGenerated.kept, every.test, shown.test)
  const heading = [
    `# Aburi diff: ${titleRef(diff.base.ref)}..${titleRef(diff.head.ref)}`,
    "",
    `**Summary**: ${summaryLine(diff, every.test.length, every.generated.length)}`,
    "",
    ...filterNote(options.statuses, diff.symbols.length - listed.length, {
      tests: fromTests.leftOut,
      generated: fromGenerated.leftOut,
    }),
  ]
  const buckets = partition(shown.authored)
  const calls = splitListedCalls(fromTests.kept, buckets)
  const impactOf =
    options.head === undefined ? null : impactIndex(options.head, headIdsOf(diff.symbols))
  const context = { notes: calleeNotesOf(diff.symbols), impactOf }
  const listedAuthored = new Set(shown.authored)
  const hiddenIds = new Set(
    diff.symbols
      .filter((change) => !listedAuthored.has(change))
      .map((change) => representativeSymbol(change).id),
  )
  // A Slice with no members, or with one no change names, is left for the Slice View to refuse.
  const slices = diff.slices.filter(
    ({ members }) => members.length === 0 || members.some((id) => !hiddenIds.has(id)),
  )
  // The sections whose entries write the calls Dependency changes leaves out.
  const entries = {
    api: plainSection(
      "## ⚠ API changes",
      renderChangedList(buckets.apiChanged, context),
      indexChanged(buckets.apiChanged),
    ),
    logic: plainSection(
      "## 🔧 Logic changes",
      renderChangedList(buckets.logicOnly, context),
      indexChanged(buckets.logicOnly),
    ),
    added: plainSection(
      "## ➕ Added",
      renderAdded(buckets.added, context),
      indexSymbols(buckets.added),
    ),
    removed: plainSection(
      "## ➖ Removed",
      renderRemoved(buckets.removed, context),
      indexRemoved(buckets.removed),
    ),
    movedChanged: plainSection(
      "## 🔀 Moved + Changed",
      renderMovedChanged(buckets.movedChanged, context),
      indexMoved(buckets.movedChanged),
    ),
    confidence: plainSection(
      "## 🎚 Confidence changes",
      renderChangedList(buckets.confidenceOnly, context),
      indexConfidence(buckets.confidenceOnly),
    ),
  }
  const sections = [
    yieldingSection("## 📋 Overview", renderOverview(buckets, impactOf)),
    entries.api,
    entries.logic,
    plainSection("## 🧵 Slice View", renderSliceView(slices, diff.symbols)),
    entries.added,
    entries.removed,
    plainSection("## ❔ Unknown", renderUnknown(buckets.unknown), indexUnknown(buckets.unknown)),
    plainSection("## 🚫 Not compared", renderNotCompared(diff.notCompared ?? [])),
    entries.movedChanged,
    foldedSection(
      "## 🔀 Moved",
      renderMoved(buckets.moved),
      `${buckets.moved.length} moved (no semantic change)`,
    ),
    plainSection("## 🧱 Component changes", renderComponentChanges(diff)),
    relyingSection(
      "## 🔗 Dependency changes",
      renderDependencyChanges(calls.unlisted, calls.listed),
      Object.values(entries),
      renderDependencyChanges(calls.unlisted, calls.listed, "shortened"),
    ),
    foldedSection(
      "## 💧 Dropped changes",
      renderDroppedToggled(buckets.droppedToggled),
      counted(buckets.droppedToggled.length, "entry", "entries"),
    ),
    entries.confidence,
    foldedSection(
      "## 🎨 Syntax-only changes",
      renderSyntaxOnly(buckets.syntaxOnly),
      `${counted(buckets.syntaxOnly.length, "symbol", "symbols")} (edited outside the API, rules, effects and middleware)`,
    ),
    foldedSection(
      "## 🧪 Test files",
      renderTestFiles(shown.test, fromTests.folded),
      counted(shown.test.length, "symbol in a test file", "symbols in test files"),
    ),
    plainSection(
      "## ⚙ Generated files",
      renderGeneratedFiles(shown.generated, fromGenerated.folded),
    ),
  ].filter((entry): entry is Section => entry !== null)

  return assemble(heading, sections, maxBytes, fullReportLocation)
}

function headIdsOf(changes: readonly SymbolChange[]): Set<string> {
  const ids = new Set<string>()
  for (const change of changes) {
    if (change.status === "removed") continue
    // An unknown change the head could not read carries the base's Symbol.
    if (change.status === "unknown" && change.absentFrom === "head") continue
    ids.add(("symbol" in change ? change.symbol : change.after).id)
  }
  return ids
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

function filterNote(
  statuses: readonly SymbolChangeStatus[] | undefined,
  leftOut: number,
  edgesLeftOut: { readonly tests: number; readonly generated: number },
): string[] {
  if (statuses === undefined || leftOut === 0) return []
  const names = SYMBOL_CHANGE_STATUSES.filter((status) => statuses.includes(status)).map(inlineCode)
  const listed =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
  const changes = counted(leftOut, "other Symbol change", "other Symbol changes")
  const edges = edgesLeftOut.tests + edgesLeftOut.generated
  const origin = [
    ...(edgesLeftOut.tests === 0 ? [] : ["test code"]),
    ...(edgesLeftOut.generated === 0 ? [] : ["generated files"]),
  ].join(" and ")
  const omitted =
    edges === 0
      ? `${changes} ${leftOut === 1 ? "is" : "are"} left out of this report; the Summary counts ${leftOut === 1 ? "it" : "them"}.`
      : `${changes} and ${counted(edges, "dependency change", "dependency changes")} from ${origin} are left out of this report; the Summary counts the Symbol ${leftOut === 1 ? "change" : "changes"}.`
  return [`> ℹ **Only ${listed} changes are listed.** ${omitted}`, ""]
}

export function projectDiffSummaryLine(diff: DiffResult): string {
  const summary = diff.summary
  return withUnknown(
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
  const line = withUnknown(
    `+${summary.added} added · -${summary.removed} ${removed} · ~${summary.changed} changed · ${summary.moved} moved · ${summary.movedChanged} moved+changed`,
    diff,
  )
  const tests = inTests === 0 ? "" : ` · ${inTests} in test files`
  const generated = inGenerated === 0 ? "" : ` · ${inGenerated} in generated files`
  return `${line}${tests}${generated}`
}

function withUnknown(line: string, diff: DiffResult): string {
  const unknown = diff.summary.unknown ?? 0
  return unknown === 0 ? line : `${line} · ?${unknown} unknown`
}
