import {
  ANNOTATIONS_SCHEMA_URL,
  type ChangedSourceOf,
  type DiffAnnotation,
  type DiffAnnotationRevision,
  type DiffAnnotations,
  type DiffResult,
  type Symbol as IRSymbol,
  type SymbolChange,
} from "@aburi/types"
import { NO_SOURCE } from "./delta"
import { type CalleeNotes, calleeNotesOf } from "./diff-block"
import { isHandler } from "./entry-labels"
import { type SectionKey, type SectionNames, sectionNames } from "./headings"
import {
  type CallGraph,
  headIdsOf,
  type ImpactRow,
  impactIndex,
  impactRows,
  type NameStyle,
  typeImpactIndex,
  typeImpactRows,
} from "./impact"
import { internalEntries } from "./internal-api"
import { byOrigin } from "./origin"
import { withOwnCalls } from "./own-calls"
import { partition } from "./partition"
import { routeRows } from "./routes"
import { projectSymbolChange } from "./symbol-change"

export interface ProjectDiffAnnotationsOptions {
  /** The head revision's call graph; absent, no annotation says who calls its Symbol. */
  readonly head?: CallGraph
  /** `false` names each section in words alone, without its emoji. */
  readonly emoji?: boolean
  /** The commit each side was read from; absent for two IR files, which name none. */
  readonly commits?: Readonly<Record<"base" | "head", string>>
  /** As `projectDiff` takes it: the lines of an annotation are those of the report's entry. */
  readonly changedSource?: ChangedSourceOf
}

type AnnotatedSection = Extract<SectionKey, "api" | "logic" | "types" | "added" | "removed">

const PLAIN: NameStyle = (text) => text

/**
 * The report's entries a reviewer is best told at the code they are about, in the report's order:
 * every entry of API, Logic and Type changes; an added Symbol that a framework calls or that has
 * effects; a removal that duplicates nothing. Test code and generated files are left out, as the
 * report folds them away.
 */
export function projectDiffAnnotations(
  given: DiffResult,
  options: ProjectDiffAnnotationsOptions = {},
): DiffAnnotations {
  const diff = { ...given, symbols: withOwnCalls(given.symbols) }
  const sourceOf = options.changedSource ?? NO_SOURCE
  const buckets = partition(
    byOrigin(diff.symbols).authored,
    internalEntries(options.head),
    sourceOf,
  )
  const impactOf =
    options.head === undefined ? null : impactIndex(options.head, headIdsOf(diff.symbols))
  const typeImpactOf = options.head === undefined ? null : typeImpactIndex(options.head)
  const write = annotationWriter(
    calleeNotesOf(diff.symbols, sourceOf),
    sectionNames(options.emoji ?? true),
    sourceOf,
  )
  return {
    $schema: ANNOTATIONS_SCHEMA_URL,
    generator: diff.generator,
    base: revision(diff.base.ref, options.commits?.base),
    head: revision(diff.head.ref, options.commits?.head),
    annotations: [
      ...buckets.apiChanged.map((entry) =>
        write(
          "api",
          entry,
          entry.after,
          impactOf === null ? [] : impactRows(impactOf(entry.after), PLAIN),
        ),
      ),
      ...buckets.logicOnly.map((entry) =>
        write(
          "logic",
          entry,
          entry.after,
          impactOf === null ? [] : impactRows(impactOf(entry.after), PLAIN),
        ),
      ),
      ...buckets.shapeOnly.map((entry) =>
        write(
          "types",
          entry,
          entry.after,
          typeImpactOf === null ? [] : typeImpactRows(typeImpactOf(entry.after), PLAIN),
        ),
      ),
      ...buckets.added
        .filter(reachesOutside)
        .map((symbol) => write("added", { status: "added", symbol }, symbol, [])),
      ...buckets.removed
        .filter((change) => (change.duplicateOf ?? null) === null)
        .map((change) => write("removed", change, change.symbol, [])),
    ],
  }
}

/** A new Symbol's code is all in the diff already; what it is not is a framework's entry or an effect. */
function reachesOutside(symbol: IRSymbol): boolean {
  return isHandler(symbol) || symbol.effects.length > 0
}

type AnnotationWriter = (
  section: AnnotatedSection,
  change: SymbolChange,
  symbol: IRSymbol,
  impact: readonly ImpactRow[],
) => DiffAnnotation

function annotationWriter(
  notes: CalleeNotes,
  names: SectionNames,
  sourceOf: ChangedSourceOf,
): AnnotationWriter {
  return (section, change, symbol, impact) => {
    const { summary, lines } = projectSymbolChange(change, notes, sourceOf)
    return {
      section,
      heading: names.title(section),
      side: section === "removed" ? "base" : "head",
      symbol: symbol.id,
      title: `${symbol.name} (${symbol.kind})`,
      summary,
      file: symbol.source.file,
      startLine: symbol.source.startLine,
      endLine: symbol.source.endLine,
      details: [...routeRows(symbol, PLAIN), ...impact].map(({ label, text }) => ({ label, text })),
      lines: [...lines],
    }
  }
}

function revision(ref: string, commit: string | undefined): DiffAnnotationRevision {
  return commit === undefined ? { ref } : { ref, commit }
}
