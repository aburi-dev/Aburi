import type { Config } from "@aburi/types"

/** How deep generated source nests in the suites that hold a plugin to reading it. */
export const GENERATED_DEPTH = 10_000

/** For a scan of such source, which a slow runner reads in more than the default time a file has. */
export const GENERATED_SOURCE_CONFIG: Config = { parseTimeoutMs: 100_000 }

/** For a test of such a scan. A runner the other suites keep busy takes over half a minute for one. */
export const GENERATED_SOURCE_TEST: { readonly timeout: number } = { timeout: 120_000 }

/** `term(0)`, `term(1)`, … joined by `separator`: a run a grammar nests one level per term. */
export function generatedRun(
  separator: string,
  term: (index: number) => string,
  count: number = GENERATED_DEPTH,
): string {
  return Array.from({ length: count }, (_, index) => term(index)).join(separator)
}
