/** The most results the search box lists. */
export const SEARCH_LIMIT = 50

/** The name a Symbol id ends with: what follows its file. */
export function qualifiedNameOf(id: string): string {
  const hash = id.indexOf("#")
  return hash === -1 ? id : id.slice(hash + 1)
}

/** The last segment of a qualified name: `place` of `Orders.place`, `create` of `Orders::create`. */
function lastSegment(qualified: string): string {
  const segments = qualified.split(/\.|::/)
  return segments[segments.length - 1] ?? qualified
}

/**
 * The ids whose Symbols `query` names, best first: the name itself, then a name it starts, then a
 * qualified name it starts, then one it is part of, then an id whose file it is part of. Case is
 * ignored; within a rank, shorter names first, then the ids in order.
 */
export function searchSymbols(
  ids: readonly string[],
  query: string,
  limit: number = SEARCH_LIMIT,
): string[] {
  const wanted = query.trim().toLowerCase()
  if (wanted.length === 0) return []
  const ranked: { id: string; rank: number; length: number }[] = []
  for (const id of ids) {
    const qualified = qualifiedNameOf(id).toLowerCase()
    const name = lastSegment(qualified)
    let rank: number
    if (name === wanted) rank = 0
    else if (name.startsWith(wanted)) rank = 1
    else if (qualified.startsWith(wanted)) rank = 2
    else if (qualified.includes(wanted)) rank = 3
    else if (id.toLowerCase().includes(wanted)) rank = 4
    else continue
    ranked.push({ id, rank, length: qualified.length })
  }
  return ranked
    .sort(
      (a, b) => a.rank - b.rank || a.length - b.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    )
    .slice(0, limit)
    .map(({ id }) => id)
}
