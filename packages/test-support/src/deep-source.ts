/** How deep generated source nests in the suites that hold a plugin to reading it. */
export const GENERATED_DEPTH = 10_000

/** `term(0)`, `term(1)`, … joined by `separator`: a run a grammar nests one level per term. */
export function generatedRun(
  separator: string,
  term: (index: number) => string,
  count: number = GENERATED_DEPTH,
): string {
  return Array.from({ length: count }, (_, index) => term(index)).join(separator)
}
