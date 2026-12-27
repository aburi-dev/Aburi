import { compareCodeUnit } from "@aburi/core"
import type { IR, NotComparedFile, PartlyReadChange, PluginRef, SymbolId } from "@aburi/types"
import { EXIT } from "../exit-codes"
import type { UnreadRoutes } from "../fail-on"
import { joinCapped } from "../listing"
import type { WarnFn } from "../warn"
import { type DiffSide, type ScanPair, SIDES } from "./diff-revisions"
import type { ScanReport } from "./scan-report"

export interface ComparedDocuments {
  baseIR: IR
  headIR: IR
  notCompared: readonly NotComparedFile[]
  partlyRead: readonly PartlyReadChange[]
  scans: ScanPair | null
  /** Each side's config when a ref diff's two scans read different ones. */
  configs: Partial<Record<DiffSide, string>> | null
}

export function faultedSides(scans: ScanPair | null): DiffSide[] | null {
  return scans === null ? null : SIDES.filter((side) => scans[side].exitCode !== EXIT.SUCCESS)
}

export function warnAboutComparison(compared: ComparedDocuments, warn: WarnFn): void {
  const { baseIR, headIR, scans } = compared
  if (headIR.stats.callResolution === undefined) {
    warn(
      `⚠ head IR has no stats.callResolution, so the call-resolution census is unavailable for this diff. Re-run \`aburi scan\` on the head revision to record it.`,
    )
  }
  warnOnUnenumerableLosses(baseIR, "base", warn)
  warnOnUnenumerableLosses(headIR, "head", warn)
  warnOnSymmetricLosses(compared.notCompared, warn)
  warnOnPartialReadings(compared.partlyRead, warn)
  warnOnUnlistedPartialReadings(baseIR, headIR, warn)
  if (scans === null) {
    warnOnPluginSetDifference(baseIR, headIR, "documents", warn)
    warnOnRecordedFaults({ base: baseIR, head: headIR }, warn)
    return
  }
  if (compared.configs !== null) warnOnPluginSetDifference(baseIR, headIR, "configs", warn)
  warnOnScanFault(scans, faultedSides(scans) ?? [], warn)
}

function warnOnScanFault(scans: ScanPair, faulted: readonly DiffSide[], warn: WarnFn): void {
  if (faulted.length === 0) return
  const clauses = faulted.map((side) => `${side}: ${describeScanFault(scans[side])}`)
  warn(
    `⚠ ${clauses.join("; ")}. This run exits 3 even though the diff was written. ` +
      `Fix it, or the comparison is against a workspace one side could not read.`,
  )
}

function describeScanFault(report: ScanReport): string {
  const withdrawn = report.extractionFailures.length
  if (withdrawn > 0) return `extraction withdrew ${withdrawn} file(s)`
  const fault = report.coverageFault
  const unnameable = report.unrepresentableFiles.length
  if (unnameable > 0 && (fault === null || fault.kind === "nothing-discovered")) {
    return `${unnameable} file(s) have names no Document path can spell`
  }
  const alsoUnnameable =
    unnameable === 0 ? "" : ` (and ${unnameable} more have names no Document path can spell)`
  if (fault === null) {
    const packages = report.unnameableRoots.length
    return packages === 0
      ? "it did not exit clean"
      : `${packages} workspace package(s) sit in directories no Document path can spell`
  }
  switch (fault.kind) {
    case "nothing-discovered":
      return "it discovered no file to read"
    case "nothing-parsed":
      return `none of the ${fault.totalFiles} file(s) it found parsed${alsoUnnameable}`
    case "below-floor":
      return `${fault.parsedFiles} of ${fault.totalFiles} file(s) parsed, below the floor the workspace set${alsoUnnameable}`
  }
}

// Both scans of a ref diff load their plugins from the working tree, so they can disagree only when
// they read different configs.
function warnOnPluginSetDifference(
  baseIR: IR,
  headIR: IR,
  made: "documents" | "configs",
  warn: WarnFn,
): void {
  const differences = pluginSetDifferences(baseIR.generator.plugins, headIR.generator.plugins)
  if (differences.length === 0) return
  const regrammared = differences.flatMap((difference) => difference.grammarChangedIn ?? [])
  const grammar =
    regrammared.length === 0
      ? ""
      : `Every Symbol parsed by ${orList(regrammared)} can be listed under Other code changes for the other grammar alone. `
  warn(
    `⚠ The base and head IRs were made with different plugins: ${differences.map((difference) => difference.said).join("; ")}. ` +
      `A Symbol whose effects, kind or role a plugin decides can be reported as changed for that alone. ${grammar}` +
      (made === "documents"
        ? `Rescan both sides with one plugin set, or diff the two revisions (\`aburi diff <base>..<head>\`), which scans both with the head's plugins.`
        : "List the same plugins in both configs, or diff without --base-config, which scans both with the head's config."),
  )
}

interface PluginDifference {
  said: string
  /** The plugin's name, when it parses under another grammar on each side. */
  grammarChangedIn?: string
}

function pluginSetDifferences(
  base: readonly PluginRef[],
  head: readonly PluginRef[],
): PluginDifference[] {
  const baseByName = new Map(base.map((plugin) => [plugin.name, plugin]))
  const headByName = new Map(head.map((plugin) => [plugin.name, plugin]))
  const names = [...new Set([...baseByName.keys(), ...headByName.keys()])].sort(compareCodeUnit)
  return names.flatMap((name) => {
    const before = baseByName.get(name)
    const after = headByName.get(name)
    if (after === undefined) {
      return before === undefined ? [] : [{ said: `${describePlugin(before)} only in base` }]
    }
    if (before === undefined) return [{ said: `${describePlugin(after)} only in head` }]
    const changes = [
      fieldChange("type", before.type, after.type),
      fieldChange("version", before.version, after.version),
      fieldChange("grammar", before.grammarRevision, after.grammarRevision),
    ].filter((change) => change !== null)
    if (changes.length === 0) return []
    const said = `${name} ${changes.join(", ")}`
    // A plugin that parses on one side only has no Symbols to re-read under a second grammar.
    const regrammared =
      before.grammarRevision !== null &&
      after.grammarRevision !== null &&
      before.grammarRevision !== after.grammarRevision
    return [regrammared ? { said, grammarChangedIn: name } : { said }]
  })
}

function orList(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`
}

function describePlugin(plugin: PluginRef): string {
  return `${plugin.name} ${plugin.version} (${plugin.type})`
}

function fieldChange(field: string, before: string | null, after: string | null): string | null {
  return before === after ? null : `${field} ${before ?? "none"} → ${after ?? "none"}`
}

function warnOnRecordedFaults(irs: Record<DiffSide, IR>, warn: WarnFn): void {
  for (const side of SIDES) {
    const withdrawn = (irs[side].stats.skippedFiles ?? []).filter(
      (file) => file.reason === "extraction-failed",
    )
    if (withdrawn.length === 0) continue
    warn(
      `⚠ ${side} IR records ${withdrawn.length} file(s) withdrawn during extraction: ${joinCapped(withdrawn.map((file) => file.path))}. ` +
        `The scan that wrote it exited 3; this diff does not, because the fault was reported where it happened.`,
    )
  }
  for (const side of SIDES) {
    const failures = irs[side].stats.effectClassifyFailures ?? []
    if (failures.length === 0) continue
    const said = failures.map(
      (failure) =>
        `${failure.plugin} on ${failure.target} in ${failure.symbolId}, line ${failure.line}`,
    )
    warn(
      `⚠ ${side} IR records ${failures.length} effect-plugin throw(s) or non-object answer(s), each read as the plugin's null: ${joinCapped(said)}. ` +
        `An effect such a plugin would have found can be missing from this diff.`,
    )
  }
}

function warnOnUnenumerableLosses(ir: IR, side: DiffSide, warn: WarnFn): void {
  if (ir.stats.skippedFiles !== undefined) return
  const unparsed = ir.stats.totalFiles - ir.stats.parsedFiles
  if (unparsed <= 0) return
  const consequence = side === "head" ? "removed" : "added"
  warn(
    `⚠ ${side} IR reports ${unparsed} file(s) it did not parse but has no stats.skippedFiles to name them, so this diff cannot tell a lost file from a deleted one. Symbols from those files are reported as ${consequence}. Re-run \`aburi scan\` on the ${side} revision to record the list.`,
  )
}

function warnOnSymmetricLosses(notCompared: readonly NotComparedFile[], warn: WarnFn): void {
  if (notCompared.length === 0) return
  warn(
    `⚠ ${notCompared.length} file(s) were skipped by both scans; see notCompared[] in diff.json: ${joinCapped(notCompared.map(renamedName))}.`,
  )
}

function warnOnPartialReadings(partlyRead: readonly PartlyReadChange[], warn: WarnFn): void {
  if (partlyRead.length === 0) return
  warn(
    `⚠ ${partlyRead.length} file(s) hold parse errors and are not known to be the same in both revisions, so a change in what the parser could not read can be missing from this diff; see partlyRead[] in diff.json: ${joinCapped(partlyRead.map(renamedName))}.`,
  )
}

function warnOnUnlistedPartialReadings(baseIR: IR, headIR: IR, warn: WarnFn): void {
  const listed: Record<DiffSide, IR["stats"]["partlyReadFiles"]> = {
    base: baseIR.stats.partlyReadFiles,
    head: headIR.stats.partlyReadFiles,
  }
  for (const side of SIDES) {
    const other = side === "base" ? "head" : "base"
    const files = listed[other] ?? []
    if (listed[side] !== undefined || files.length === 0) continue
    warn(
      `⚠ ${side} IR has no stats.partlyReadFiles, so this diff cannot tell which of the ${files.length} file(s) the ${other} IR read with parse errors have changed, and partlyRead[] names none: ${joinCapped(files.map((file) => file.path))}. Re-run \`aburi scan\` on the ${side} revision to record the list.`,
    )
  }
}

// `removed` counted every removal before it left duplicates out, so a workflow that kept its gate
// across an upgrade would otherwise narrow without a line in its log.
export function warnOnUncountedDuplicates(
  duplicates: readonly SymbolId[],
  setBy: string | null,
  warn: WarnFn,
): void {
  if (duplicates.length === 0) return
  warn(
    `⚠ ${gateOf(setBy)} removed did not count ${duplicates.length} removal(s) of a duplicate whose body a head Symbol holds (removed:duplicate counts them): ${joinCapped(duplicates)}.`,
  )
}

// `logic-changed` counted every logic change before it left out the ones renames account for, so
// a workflow that kept its gate across an upgrade would otherwise narrow without a line in its log.
export function warnOnUncountedRenames(
  renamed: readonly SymbolId[],
  setBy: string | null,
  warn: WarnFn,
): void {
  if (renamed.length === 0) return
  warn(
    `⚠ ${gateOf(setBy)} logic-changed did not count ${renamed.length} logic change(s) a rename alone accounts for (logic-changed:renamed counts them): ${joinCapped(renamed)}.`,
  )
}

export function warnOnUnreadRoutes(
  unread: readonly UnreadRoutes[],
  setBy: string | null,
  warn: WarnFn,
): void {
  for (const { side, extKind, symbols } of unread) {
    const missed =
      side === "base"
        ? "one the head no longer serves is not counted"
        : "one the head still serves can be counted as removed"
    warn(
      `⚠ ${gateOf(setBy)} counts routes by the endpoints a scan records, and the ${side} IR records none for its ${symbols} ${extKind} Symbol(s): ${missed}.`,
    )
  }
}

function gateOf(setBy: string | null): string {
  return setBy === null ? "--fail-on" : "diff.failOn"
}

function renamedName(file: NotComparedFile | PartlyReadChange): string {
  return file.basePath === undefined ? file.path : `${file.basePath} → ${file.path}`
}
