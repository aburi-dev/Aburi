import picomatch from "picomatch"
import { isNegated } from "./scan/drop-patterns"

/** Characters no path of one file a manifest names holds, but a glob or a Symbol id does. */
export const NOT_A_PATH: RegExp = /[*?[\]{}!#]/

export interface PublicFiles {
  /** Whether an entry is the file's own path. */
  names(file: string): boolean
  /** Whether a glob matches the file and no `!` entry takes it out. */
  matches(file: string): boolean
}

/** The files a Component's `publicApi` makes public, a Symbol id naming none. */
export function publicFilesOf(publicApi: readonly string[]): PublicFiles {
  const named = new Set(publicApi)
  const globs = publicApi.filter((entry) => NOT_A_PATH.test(entry) && !entry.includes("#"))
  const included = globs.filter((entry) => !isNegated(entry))
  const excluded = globs.filter(isNegated).map((entry) => entry.slice(1))
  const isIncluded = matcherOf(included)
  const isExcluded = matcherOf(excluded)
  return {
    names: (file) => named.has(file),
    matches: (file) => isIncluded(file) && !excluded.includes(file) && !isExcluded(file),
  }
}

function matcherOf(globs: readonly string[]): (file: string) => boolean {
  return globs.length === 0 ? () => false : picomatch([...globs], { dot: true, posix: true })
}
