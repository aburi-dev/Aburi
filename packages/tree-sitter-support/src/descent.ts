/**
 * A walk that goes below a node by yielding the walk of what is there instead of calling it, so
 * how deep a tree nests is bounded by the heap: `a + b + c …` nests one level per operator, and
 * generated source holds thousands.
 */
export interface Descent<T = void> extends Generator<Descent<unknown>, T, unknown> {}

/** Runs a walk to its end, each walk it yields run to its own before it goes on. */
export function descend<T>(walk: Descent<T>): T {
  const open: Descent<unknown>[] = []
  let at: Descent<unknown> = walk
  let settled: unknown
  for (;;) {
    const step = at.next(settled)
    if (step.done !== true) {
      open.push(at)
      at = step.value
      settled = undefined
      continue
    }
    settled = step.value
    const above = open.pop()
    if (above === undefined) return settled as T
    at = above
  }
}

/** `yield* resultOf(walk)` is what `walk` returns, as `yield walk` alone says nothing of its type. */
export function* resultOf<T>(walk: Descent<T>): Descent<T> {
  return (yield walk) as T
}
