/** The subpath patterns of a `package.json` `exports` map, where a `*` stands for any text, slashes included. */

export interface ExportsTarget {
  /** Where in the map the value sits: `exports["."]["import"][0]`. */
  readonly field: string
  /** The value as written, a string or not. */
  readonly value: unknown
  /** The `exports` key it sits under, `.` for a map of conditions alone. */
  readonly subpath: string
}

/** Every value of the map, through conditions and arrays, in the order it is written. */
export function exportsTargets(exports: unknown): ExportsTarget[] {
  if (!mapsSubpaths(exports)) return leavesOf(exports, "exports", ".")
  return Object.entries(exports).flatMap(([subpath, value]) =>
    leavesOf(value, `exports[${JSON.stringify(subpath)}]`, subpath),
  )
}

/**
 * The files a pattern would make public that the map keeps private, by a key whose every value is
 * `null`: `{ "./*": "./src/*.ts", "./internal/*": null }` gives `./src/internal/*.ts`. Where a
 * pattern that does not lead to such a subpath gives files at the same place, they stay public.
 */
export function blockedTargets(targets: readonly ExportsTarget[]): string[] {
  const open = targets.filter((target): target is OpenTarget => typeof target.value === "string")
  const openSubpaths = new Set(open.map(({ subpath }) => subpath))
  const subpaths = new Set(targets.map(({ subpath }) => subpath))
  const patterns = open.filter(({ subpath }) => subpath.includes("*"))
  return [...subpaths].flatMap((subpath) => {
    if (openSubpaths.has(subpath)) return []
    const reaching = patterns.map((target) => ({ target, star: starReaching(target, subpath) }))
    const others = reaching.flatMap(({ target, star }) => (star === null ? [target.value] : []))
    return reaching.flatMap(({ target, star }) => {
      if (star === null) return []
      const path = target.value.replaceAll("*", () => star)
      return others.some((other) => mayMeet(other, path)) ? [] : [path]
    })
  })
}

/**
 * The globs that match what a target with a `*` may name: a glob's own `*` stops at a slash, and
 * one that crosses it is a segment of its own.
 */
export function subpathGlobs(target: string): string[] {
  return target
    .split("*")
    .reduce<string[]>(
      (globs, after, index) => (index === 0 ? [after] : globs.flatMap((g) => crossing(g, after))),
      [],
    )
}

function crossing(before: string, after: string): string[] {
  if (after.startsWith("/")) return [`${before}*/**${after}`]
  if (before === "" || before.endsWith("/")) return [`${before}**/*${after}`]
  return [`${before}*${after}`, `${before}*/**/*${after}`]
}

interface OpenTarget extends ExportsTarget {
  readonly value: string
}

function mapsSubpaths(exports: unknown): exports is Record<string, unknown> {
  return (
    typeof exports === "object" &&
    exports !== null &&
    !Array.isArray(exports) &&
    Object.keys(exports).some((key) => key.startsWith("."))
  )
}

function leavesOf(value: unknown, field: string, subpath: string): ExportsTarget[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => leavesOf(entry, `${field}[${index}]`, subpath))
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, entry]) =>
      leavesOf(entry, `${field}[${JSON.stringify(key)}]`, subpath),
    )
  }
  return [{ field, value, subpath }]
}

/**
 * What a pattern's `*` stands for where it leads to `subpath`, a pattern or not; null where it does
 * not, or where Node.js asks the pattern first, as it does the one with more text before its `*`,
 * then the longer.
 */
function starReaching({ subpath: pattern }: OpenTarget, subpath: string): string | null {
  const [base = "", trailer = ""] = pattern.split("*")
  const [start = "", end] = subpath.split("*")
  if (!start.startsWith(base)) return null
  const past = start.slice(base.length)
  if (end === undefined) {
    const star = past.slice(0, past.length - trailer.length)
    return past.endsWith(trailer) && star !== "" ? star : null
  }
  if (past === "" && end.length <= trailer.length) return null
  if (end.endsWith(trailer)) return `${past}*${end.slice(0, end.length - trailer.length)}`
  return trailer.endsWith(end) ? `${past}*` : null
}

/** Whether two paths, a `*` in either standing for any text, may name one file. */
function mayMeet(a: string, b: string): boolean {
  const [ours = ""] = a.split("*")
  const [theirs = ""] = b.split("*")
  return ours.startsWith(theirs) || theirs.startsWith(ours)
}
