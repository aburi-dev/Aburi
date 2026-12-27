import { ANY, canonicalRoutePath, routePattern } from "./endpoint-path"

const NAME = /^[A-Za-z_$][\w$]*$/
const SYNTAX = /[:*?+()[\]{}\\]/
const OPTIONAL_PARAMETER = /^:[A-Za-z_$][\w$]*\?$/
const OPTIONAL_WILDCARD = /(?:\{\/|\/\{)\*([A-Za-z_$][\w$]*)\}$/

export interface RoutePatternOptions {
  /** Leads the path with a prefix its file does not say. */
  readonly unknownPrefix?: boolean
}

/**
 * The paths a route written in the path-to-regexp syntax Express and NestJS share is served at, its
 * pieces joined as a router joins them, in the one form routes are declared in: one with and one
 * without each part it makes optional, `:name?` or a `{…}` group. `null` where a piece says what
 * that form cannot: a repeated parameter, a regular expression, a wildcard within a segment, or
 * more optional parts than a route has.
 */
export function routePathsOfPattern(
  pieces: readonly string[],
  options: RoutePatternOptions = {},
): string[] | null {
  const pattern = pieces
    .flatMap((piece) => piece.split("/"))
    .filter((segment) => segment.length > 0)
    .map((segment) =>
      OPTIONAL_PARAMETER.test(segment) ? `{/${segment.slice(0, -1)}}` : `/${segment}`,
    )
    .join("")
  // Any number of segments, none included, which the route form spells as one path.
  const wildcard = OPTIONAL_WILDCARD.exec(pattern)
  const spellings = groupsWrittenOut(wildcard === null ? pattern : pattern.slice(0, wildcard.index))
  if (spellings === null) return null
  const rest = wildcard === null ? "" : `/{${wildcard[1]}...}`
  const prefix = options.unknownPrefix === true ? ANY : ""
  const paths: string[] = []
  for (const spelling of spellings) {
    const translated = translatedPath(spelling)
    const path = translated === null ? null : canonicalRoutePath(`${prefix}/${translated}${rest}`)
    if (path === null) return null
    paths.push(path)
  }
  return distinctPaths(paths).reverse()
}

/** A segment in the form routes are declared in. */
export interface RoutePathSegment {
  readonly text: string
  /** Whether the route is served without it too. */
  readonly optional: boolean
}

/**
 * The paths a route of `segments` is served at, for a framework that makes whole segments optional:
 * one with and one without each. `null` for a segment outside the form, or for more optional ones
 * than a route has.
 */
export function routePathsOfSegments(segments: readonly RoutePathSegment[]): string[] | null {
  if (segments.filter(({ optional }) => optional).length > MOST_GROUPS) return null
  let spellings = [""]
  for (const { text, optional } of segments) {
    spellings = spellings.flatMap((spelling) =>
      optional ? [`${spelling}/${text}`, spelling] : [`${spelling}/${text}`],
    )
  }
  const paths: string[] = []
  for (const spelling of spellings) {
    const path = canonicalRoutePath(spelling === "" ? "/" : spelling)
    if (path === null) return null
    paths.push(path)
  }
  return distinctPaths(paths).reverse()
}

/** `/:a?/:b?` serves one segment as `a`, so the path that leaves `a` out adds none. */
function distinctPaths(paths: readonly string[]): string[] {
  const byShape = new Map<string, string>()
  for (const path of paths) {
    const shape = routePattern(path)
    if (!byShape.has(shape)) byShape.set(shape, path)
  }
  return [...byShape.values()]
}

/** The one path a pattern is served at, as `routePathsOfPattern` reads it; `null` for several too. */
export function routePathOfPattern(
  pieces: readonly string[],
  options: RoutePatternOptions = {},
): string | null {
  const paths = routePathsOfPattern(pieces, options)
  return paths?.length === 1 ? (paths[0] ?? null) : null
}

// Each group doubles the paths, so a pattern no router is written with is refused, not written out.
const MOST_GROUPS = 4

/** `pattern` with each `{…}` group written and left out, the most written first. */
function groupsWrittenOut(pattern: string): string[] | null {
  return pattern.split("{").length - 1 > MOST_GROUPS ? null : writtenOut(pattern)
}

function writtenOut(pattern: string): string[] | null {
  const open = pattern.indexOf("{")
  if (open < 0) return pattern.includes("}") ? null : [pattern]
  const close = closingBrace(pattern, open)
  if (close === null) return null
  const before = pattern.slice(0, open)
  const group = writtenOut(pattern.slice(open + 1, close))
  const after = writtenOut(pattern.slice(close + 1))
  if (before.includes("}") || group === null || after === null) return null
  const written: string[] = []
  for (const inner of [...group, ""]) {
    for (const tail of after) {
      const text = joined([before, inner, tail])
      if (text === null) return null
      written.push(text)
    }
  }
  return written
}

/** The pieces as one text; `null` where a group's edge ends a name that the text past it goes on. */
function joined(pieces: readonly string[]): string | null {
  let text = ""
  for (const piece of pieces) {
    if (NAMED_AT_END.test(text) && NAME_CHARACTER.test(piece)) return null
    text += piece
  }
  return text
}

const NAMED_AT_END = /[:*][\w$]+$/
const NAME_CHARACTER = /^[\w$]/

function closingBrace(pattern: string, open: number): number | null {
  let depth = 0
  for (let at = open; at < pattern.length; at++) {
    if (pattern[at] === "{") depth += 1
    if (pattern[at] === "}") depth -= 1
    if (depth === 0) return at
  }
  return null
}

function translatedPath(spelling: string): string | null {
  const segments: string[] = []
  for (const segment of spelling.split("/")) {
    if (segment.length === 0) continue
    const translated = translatedSegment(segment)
    if (translated === null) return null
    segments.push(translated)
  }
  return segments.join("/")
}

function translatedSegment(segment: string): string | null {
  if (segment === ANY) return "{...}"
  const name = segment.slice(1)
  if (segment.startsWith(":")) return NAME.test(name) ? `{${name}}` : null
  // A named wildcard takes one segment at least.
  if (segment.startsWith(ANY)) return NAME.test(name) ? `{${name}}/{...}` : null
  return SYNTAX.test(segment) ? null : segment
}
