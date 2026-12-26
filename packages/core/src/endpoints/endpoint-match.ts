import { ANY, type HttpPath, type RouteSegment, routeSegment, splitHttpPath } from "./endpoint-path"

/** A route's HTTP path read once, for every request it is compared with. */
export interface ReadRoute {
  readonly unknownPrefix: boolean
  readonly segments: readonly RouteSegment[]
}

export function readRoutePath(path: string): ReadRoute | null {
  const parsed = splitHttpPath(path)
  if (parsed === null) return null
  const segments: RouteSegment[] = []
  for (const segment of parsed.segments) {
    const read = routeSegment(segment)
    if (read === null) return null
    segments.push(read)
  }
  return { unknownPrefix: parsed.unknownPrefix, segments }
}

/**
 * How closely a route serves a request, compared field by field, the first that differs deciding:
 * the request's literal segments a literal of the route equals, then those whose written text a
 * literal of the route holds around a substitution, then the segments a parameter of the route
 * takes, where a catch-all takes none, then whether the route ends in no catch-all. A router prefers
 * a written route to a parameter and a parameter to a catch-all, and a substitution most likely
 * fills a parameter.
 */
export interface MatchScore {
  readonly exact: number
  readonly partial: number
  readonly parameters: number
  readonly closed: 0 | 1
}

export function compareMatchScores(a: MatchScore, b: MatchScore): number {
  return compareSegmentsMatched(a, b) || a.closed - b.closed
}

/** `compareMatchScores` as it was before a catch-all gave way to the route it also serves. */
export function compareSegmentsMatched(a: MatchScore, b: MatchScore): number {
  return a.exact - b.exact || a.partial - b.partial || a.parameters - b.parameters
}

/**
 * How closely the route serves the request, or `null` where it does not serve it at all. A prefix
 * either side leaves unsaid may stand for any segments of the other, so every way of lining the two
 * up is tried and the closest kept, and only a line-up that shares written text counts.
 */
export function httpMatchScore(request: HttpPath, route: ReadRoute): MatchScore | null {
  const lineUps: (MatchScore | null)[] = []
  const routeSkips = request.unknownPrefix ? route.segments.length : 0
  for (let skipped = 0; skipped <= routeSkips; skipped++) {
    lineUps.push(alignedScore(request.segments, 0, route.segments, skipped))
  }
  const requestSkips = route.unknownPrefix ? request.segments.length : 0
  for (let skipped = 1; skipped <= requestSkips; skipped++) {
    lineUps.push(alignedScore(request.segments, skipped, route.segments, 0))
  }
  let best: MatchScore | null = null
  for (const score of lineUps) {
    if (score !== null && (best === null || compareMatchScores(score, best) > 0)) best = score
  }
  if (best === null) return null
  // Behind an unsaid prefix, a match without shared text says nothing about where either is.
  const unsaid = request.unknownPrefix || route.unknownPrefix
  return unsaid && best.exact + best.partial === 0 ? null : best
}

function alignedScore(
  request: readonly string[],
  from: number,
  route: readonly RouteSegment[],
  start: number,
): MatchScore | null {
  const remaining = request.length - from
  const routeLength = route.length - start
  const rest = route.at(-1)?.kind === "rest" && routeLength > 0
  const fixed = rest ? routeLength - 1 : routeLength
  if (rest ? remaining < fixed : remaining !== fixed) return null
  let exact = 0
  let partial = 0
  let parameters = 0
  for (let index = 0; index < fixed; index++) {
    const written = request[from + index] as string
    const segment = route[start + index] as RouteSegment
    if (segment.kind === "parameter") parameters += 1
    if (segment.kind !== "literal") continue
    if (!written.includes(ANY)) {
      if (written !== segment.text) return null
      exact += 1
    } else if (!globMatches(written, segment.text)) return null
    else if (written !== ANY) partial += 1
  }
  return { exact, partial, parameters, closed: rest ? 0 : 1 }
}

/** `*` in a request's segment stands for a substitution, which may write any run of characters. */
function globMatches(pattern: string, text: string): boolean {
  const [first = "", ...pieces] = pattern.split(ANY)
  if (!text.startsWith(first)) return false
  const last = pieces.pop() ?? ""
  let at = first.length
  for (const piece of pieces) {
    const found = text.indexOf(piece, at)
    if (found < 0) return false
    at = found + piece.length
  }
  return text.length - last.length >= at && text.endsWith(last)
}
