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
 * How many of the request's literal segments a literal of the route matches, or `-1` where the
 * route does not serve the request at all. A prefix either side leaves unsaid may stand for any
 * segments of the other, so every way of lining the two up is tried and the closest kept, and only
 * a line-up that shares a literal counts.
 */
export function httpMatchScore(request: HttpPath, route: ReadRoute): number {
  let best = -1
  const offsets = (unsaid: boolean, other: number) => (unsaid ? other : 0)
  for (
    let skipped = 0;
    skipped <= offsets(request.unknownPrefix, route.segments.length);
    skipped++
  ) {
    best = Math.max(best, alignedScore(request.segments, 0, route.segments, skipped))
  }
  for (
    let skipped = 1;
    skipped <= offsets(route.unknownPrefix, request.segments.length);
    skipped++
  ) {
    best = Math.max(best, alignedScore(request.segments, skipped, route.segments, 0))
  }
  // Behind an unsaid prefix, a match without a shared literal says nothing about where either is.
  const placed = request.unknownPrefix || route.unknownPrefix ? 1 : 0
  return best < placed ? -1 : best
}

function alignedScore(
  request: readonly string[],
  from: number,
  route: readonly RouteSegment[],
  start: number,
): number {
  const remaining = request.length - from
  const routeLength = route.length - start
  const rest = route.at(-1)?.kind === "rest" && routeLength > 0
  const fixed = rest ? routeLength - 1 : routeLength
  if (rest ? remaining < fixed : remaining !== fixed) return -1
  let score = 0
  for (let index = 0; index < fixed; index++) {
    const matched = segmentScore(
      request[from + index] as string,
      route[start + index] as RouteSegment,
    )
    if (matched < 0) return -1
    score += matched
  }
  return score
}

function segmentScore(request: string, route: RouteSegment): number {
  if (route.kind !== "literal") return 0
  if (!request.includes(ANY)) return request === route.text ? 1 : -1
  return globMatches(request, route.text) ? 0 : -1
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
