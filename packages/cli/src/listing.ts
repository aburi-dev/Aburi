import type { WarnFn } from "./warn"

export const MAX_LISTED = 10
/** Higher than `MAX_LISTED`, since a reader picks the answer out of the candidates. */
const MAX_CANDIDATES = 50

function capListing<T>(
  items: readonly T[],
  max: number = MAX_LISTED,
): { listed: readonly T[]; hidden: number } {
  return { listed: items.slice(0, max), hidden: Math.max(0, items.length - max) }
}

export function writeListing(items: readonly string[], write: WarnFn): void {
  const { listed, hidden } = capListing(items)
  for (const item of listed) write(`    ${item}`)
  if (hidden > 0) write(`    …and ${hidden} more`)
}

export function writeFullListing(items: readonly string[], write: WarnFn): void {
  for (const item of items) write(`    ${item}`)
}

export function candidateListing(argument: string, ids: readonly string[]): string {
  const { listed, hidden } = capListing(ids, MAX_CANDIDATES)
  const lines = [`Multiple matches for "${argument}":`, ...listed.map((id) => `  ${id}`)]
  if (hidden > 0) lines.push(`  …and ${hidden} more`)
  const shorten = hidden > 0 ? ", or a longer part of the name to shorten the list" : ""
  return `${lines.join("\n")}\n\nSpecify the full id to disambiguate${shorten}.\n`
}

export function joinCapped(items: readonly string[]): string {
  const { listed, hidden } = capListing(items)
  return `${listed.join(", ")}${hidden > 0 ? `, and ${hidden} more` : ""}`
}
