import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"

const ANY_TEXT = /^\.[*+]\??$/
const NAMED_GROUP = /^\?P<([^\W\d]\w*)>/u
const NEGATED_CLASS = /\[\^(?:\\.|[^\]\\])*\]/g
// What a segment of literal text holds, an escaped mark being the mark.
const LITERAL = /^(?:[\w~!$&',;=:@%-]|\\[.\-~_+@])+$/u

/**
 * The path a pattern matches, in the core's grammar: each group that fills a segment a parameter, and
 * null for a pattern the grammar has no form for. `isWhole` asks for what the whole request matches,
 * so that a pattern with no `$` leaves the rest of the path open.
 */
export function regexPath(pattern: string, isWhole: boolean): string | null {
  const isAnchored = pattern.startsWith("^")
  const opened = isAnchored ? pattern.slice(1) : pattern
  const closed = opened.replace(/(?:\/\?)?(?:\$|\\Z)$/, "")
  const isOpen = isWhole && closed === opened
  const segments = splitOutsideGroups(closed)
  const isDirectory = segments.at(-1) === ""
  const written: string[] = []
  const said = segments.filter((segment) => segment !== "")
  for (const [at, segment] of said.entries()) {
    const read = segmentOf(segment, at === said.length - 1)
    if (read === null) return null
    written.push(read)
  }
  if (isOpen && isDirectory && !written.at(-1)?.endsWith("...}")) written.push("{rest...}")
  return `${isAnchored ? "/" : UNKNOWN_HTTP_PREFIX}${written.join("/")}`
}

function segmentOf(segment: string, isLast: boolean): string | null {
  const group = segment.startsWith("(") && closesAtEnd(segment) ? segment.slice(1, -1) : null
  if (group === null) {
    if (ANY_TEXT.test(segment)) return isLast ? "{rest...}" : null
    return LITERAL.test(segment) ? segment.replaceAll("\\", "") : null
  }
  const name = NAMED_GROUP.exec(group)?.[1]
  const matched = group.replace(NAMED_GROUP, "").replace(/^\?:/, "")
  if (ANY_TEXT.test(matched)) return isLast ? `{${name ?? "rest"}...}` : null
  // `[^/]` leaves a slash out where another mark would match one.
  const isWithinSegment = !matched.replaceAll(NEGATED_CLASS, "").includes("/")
  return isWithinSegment ? `{${name ?? "arg"}}` : null
}

function closesAtEnd(segment: string): boolean {
  return groupEnds(segment).at(0) === segment.length - 1
}

/** Where each outermost group of a pattern closes. */
function groupEnds(pattern: string): number[] {
  const ends: number[] = []
  let depth = 0
  for (const [at, character] of marksOf(pattern)) {
    if (character === "(") depth++
    else if (character === ")") {
      depth--
      if (depth === 0) ends.push(at)
    }
  }
  return ends
}

function splitOutsideGroups(pattern: string): string[] {
  const segments: string[] = []
  let depth = 0
  let from = 0
  for (const [at, character] of marksOf(pattern)) {
    if (character === "(") depth++
    else if (character === ")") depth--
    else if (character === "/" && depth === 0) {
      segments.push(pattern.slice(from, at))
      from = at + 1
    }
  }
  segments.push(pattern.slice(from))
  return segments
}

/** Each character that is neither escaped nor in a class, and where it is. */
function* marksOf(pattern: string): Generator<readonly [number, string]> {
  let inClass = false
  for (let at = 0; at < pattern.length; at++) {
    const character = pattern.charAt(at)
    if (character === "\\") at++
    else if (inClass) inClass = character !== "]"
    else if (character === "[") inClass = true
    else yield [at, character]
  }
}
