import { type Symbol as IRSymbol, representativeSymbol, type SymbolChange } from "@aburi/types"
import { compareStrings, inlineCode } from "../format"
import { classIndex, type EntryLabel, labelOf, pathSegments } from "./entry-labels"
import type { CallGraph, EntryPoint, ImpactOf } from "./impact"

/** What a Slice's heading says it is, in place of the members its trees start from. */
export interface SliceName {
  /** The entry points are above the Slice in the head, not among its members. */
  readonly reached: boolean
  readonly subject: string
}

export type SliceNamer = (
  members: readonly IRSymbol[],
  starts: readonly IRSymbol[],
) => SliceName | null

export function sliceNamer(
  changes: readonly SymbolChange[],
  head: CallGraph | undefined,
  impactOf: ImpactOf | null,
): SliceNamer {
  const ownerOf = classIndex(head?.symbols ?? [], changes.map(representativeSymbol))
  return (members, starts) => {
    const held = subjectOf(members.flatMap((member) => labelOf(member, ownerOf) ?? []))
    if (held !== null) return { reached: false, subject: held }
    if (impactOf === null) return null
    const above = new Map<string, EntryPoint>()
    for (const start of starts) {
      const { reach } = impactOf(start)
      if (reach.kind !== "walked") continue
      // Part of the entry points would be named as if they were all.
      if (reach.stopped) return null
      for (const entry of reach.entryPoints) above.set(entry.symbol.id, entry)
    }
    const reached = subjectOf(
      [...above.values()]
        .sort((a, b) => compareStrings(a.symbol.id, b.symbol.id))
        .flatMap(({ label }) => label ?? []),
    )
    return reached === null ? null : { reached: true, subject: reached }
  }
}

function subjectOf(labels: readonly EntryLabel[]): string | null {
  const distinct = [...new Map(labels.map((label) => [label.text, label])).values()]
  const [first, ...rest] = distinct
  if (first === undefined) return null
  if (rest.length === 0) return inlineCode(first.text)
  const prefix = sharedPath(distinct)
  return prefix === null
    ? `${inlineCode(first.text)} and ${rest.length} more`
    : `${distinct.length} entry points under ${inlineCode(prefix)}`
}

/** The longest run of whole leading segments every label's path shares; none for the root alone. */
function sharedPath(labels: readonly EntryLabel[]): string | null {
  let shared: string[] | null = null
  for (const { path } of labels) {
    if (path === null) return null
    const segments = pathSegments(path)
    shared = shared === null ? segments : shared.slice(0, commonLength(shared, segments))
  }
  return shared === null || shared.length === 0 ? null : `/${shared.join("/")}`
}

function commonLength(a: readonly string[], b: readonly string[]): number {
  let length = 0
  while (length < a.length && length < b.length && a[length] === b[length]) length++
  return length
}
