/**
 * The edges a longer path already implies, of `edges`, one for each ordered pair: `a → c` where
 * `a → b → … → c`. Drawing only the rest keeps a dependency graph readable, since a package that
 * depends on many usually depends on their dependencies too.
 *
 * Each edge is judged against the edges still drawn, one at a time in order, so that two edges into
 * a cycle never both go on each other's account: every Component still reaches what it reached.
 * The path may not pass through `a`, so an edge whose only other path runs back through its source
 * is kept.
 */
export function impliedEdges(
  count: number,
  edges: readonly { readonly from: number; readonly to: number }[],
): Set<number> {
  const outgoing: Set<number>[] = Array.from({ length: count }, () => new Set())
  for (const { from, to } of edges) {
    if (from !== to) outgoing[from]?.add(to)
  }
  const implied = new Set<number>()
  for (const [index, { from, to }] of edges.entries()) {
    if (from !== to && reachesWithout(outgoing, from, to)) {
      outgoing[from]?.delete(to)
      implied.add(index)
    }
  }
  return implied
}

/** Whether a path from `from` that does not take the edge `from → to`, nor return to `from`, reaches `to`. */
function reachesWithout(
  outgoing: readonly ReadonlySet<number>[],
  from: number,
  to: number,
): boolean {
  const seen = new Set<number>([from, to])
  const queue = [...(outgoing[from] ?? [])].filter((next) => next !== to)
  for (const next of queue) seen.add(next)
  for (let at = 0; at < queue.length; at++) {
    for (const next of outgoing[queue[at] ?? from] ?? []) {
      if (next === to) return true
      if (!seen.has(next)) {
        seen.add(next)
        queue.push(next)
      }
    }
  }
  return false
}
