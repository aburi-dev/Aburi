import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"

/** One segment of a route's path in the core's grammar; null for one the grammar has no form for. */
export type SegmentReader = (segment: string, isLast: boolean) => string | null

// What a route's literal cannot hold: a parameter beside text, or what a URL's path never reads as.
const NO_LITERAL = /[{}<>*?#]|^\.\.?$/

/** A segment that is no parameter, as the core's grammar writes it. */
export function literalSegment(segment: string): string | null {
  return NO_LITERAL.test(segment) ? null : segment
}

/** The parameter `name` matching one segment, or with `isRest` every one that is left. */
export function parameterSegment(name: string, isRest: boolean, isLast: boolean): string | null {
  if (!isRest) return `{${name}}`
  return isLast ? `{${name}...}` : null
}

/**
 * The path a route is written with, as the pieces the file spells of it and null for each it does
 * not, in the core's grammar: led by the prefix no file says where its beginning is unsaid, and null
 * where it leaves out more than that.
 */
export function pathOf(pieces: readonly (string | null)[], read: SegmentReader): string | null {
  const unsaid = pieces.lastIndexOf(null)
  const said = pieces.slice(unsaid + 1).join("")
  // What follows an unsaid piece up to the next slash may be the end of a segment it begins.
  const from = unsaid < 0 ? 0 : said.indexOf("/")
  if (from < 0 || (unsaid < 0 && said !== "" && !said.startsWith("/"))) return null
  const segments = said
    .slice(from)
    .split("/")
    .filter((segment) => segment !== "")
  // A prefix alone, `f"{API}/"`, leaves out the whole path.
  if (unsaid >= 0 && segments.length === 0) return null
  const written = segments.map((segment, at) => read(segment, at === segments.length - 1))
  if (written.includes(null)) return null
  return `${unsaid < 0 ? "/" : UNKNOWN_HTTP_PREFIX}${written.join("/")}`
}

/** `path` under `prefix`, in its one spelling; one led by a prefix no file says is where it was. */
export function pathUnder(prefix: string, path: string): string {
  if (path.startsWith(UNKNOWN_HTTP_PREFIX)) return path
  const isUnsaid = prefix.startsWith(UNKNOWN_HTTP_PREFIX)
  const said = isUnsaid ? prefix.slice(UNKNOWN_HTTP_PREFIX.length) : prefix
  const segments = `${said}/${path}`.split("/").filter((segment) => segment !== "")
  return `${isUnsaid ? UNKNOWN_HTTP_PREFIX : "/"}${segments.join("/")}`
}

/** A path as `middleware` spells it, one the file does not say whole as computed. */
export function spelledPath(path: string | null): string {
  if (path === null || path.startsWith(UNKNOWN_HTTP_PREFIX)) return COMPUTED_TARGET_SEGMENT
  const segments = path.split("/").filter((segment) => segment !== "")
  return `/${segments.join("/")}`
}
