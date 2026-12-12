/**
 * The edges a longer path already implies: `a → c` where `a → b → … → c`. Drawing only the rest
 * keeps a dependency graph readable, since a package that depends on many usually depends on their
 * dependencies too. The path may not pass through `a`, so an edge on a cycle is kept.
 */
export function impliedEdges(
  count: number,
  edges: readonly { readonly from: number; readonly to: number }[],
): Set<number> {
  const outgoing: number[][] = Array.from({ length: count }, () => [])
  for (const { from, to } of edges) {
    if (from !== to) outgoing[from]?.push(to)
  }
  const implied = new Set<number>()
  for (const [index, { from, to }] of edges.entries()) {
    if (from === to) continue
    const seen = new Set<number>([from])
    const queue = (outgoing[from] ?? []).filter((next) => next !== to)
    for (const next of queue) seen.add(next)
    let reached = false
    while (queue.length > 0 && !reached) {
      const node = queue.shift() ?? 0
      for (const next of outgoing[node] ?? []) {
        if (next === to) {
          reached = true
          break
        }
        if (!seen.has(next)) {
          seen.add(next)
          queue.push(next)
        }
      }
    }
    if (reached) implied.add(index)
  }
  return implied
}
