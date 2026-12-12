import { ANY, canonicalRoutePath } from "./endpoint-path"

const NAME = /^[A-Za-z_$][\w$]*$/
const SYNTAX = /[:*?+()[\]{}]/

/**
 * A route path written in the path-to-regexp syntax Express and NestJS share, its pieces joined as
 * a router joins them, in the one form routes are declared in. `null` where a piece says what that
 * form cannot: an optional or repeated parameter, a regular expression, a wildcard within a
 * segment. `unknownPrefix` leads the path with a prefix its file does not say.
 */
export function routePathOfPattern(
  pieces: readonly string[],
  options: { readonly unknownPrefix?: boolean } = {},
): string | null {
  const segments: string[] = []
  for (const piece of pieces) {
    for (const segment of piece.split("/")) {
      if (segment.length === 0) continue
      const translated = translatedSegment(segment)
      if (translated === null) return null
      segments.push(translated)
    }
  }
  return canonicalRoutePath(`${options.unknownPrefix === true ? ANY : ""}/${segments.join("/")}`)
}

function translatedSegment(segment: string): string | null {
  if (segment === ANY) return "{...}"
  const parameter = segment.startsWith(":") ? segment.slice(1) : null
  if (parameter !== null) return NAME.test(parameter) ? `{${parameter}}` : null
  const rest = segment.startsWith("{*") && segment.endsWith("}") ? segment.slice(2, -1) : null
  const splat = rest ?? (segment.startsWith(ANY) ? segment.slice(ANY.length) : null)
  if (splat !== null) return NAME.test(splat) ? `{${splat}...}` : null
  return SYNTAX.test(segment) ? null : segment
}
