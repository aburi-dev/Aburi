import { routePathsOfPattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"

/** A path under a prefix, joined as Fastify joins them; `/` under a prefix is the prefix. */
export function joinPath(prefix: string, path: string): string {
  if (path === "/" && prefix !== "") return prefix
  if (prefix.endsWith("/") && path.startsWith("/")) return `${prefix}${path.slice(1)}`
  return `${prefix}${path}`
}

/** A plugin's prefix under its parent's, joined as Fastify joins them. */
export function joinPrefix(parent: string, prefix: string | null): string {
  if (prefix === null || prefix === "") return parent
  if (prefix.startsWith(COMPUTED_TARGET_SEGMENT)) return `${parent}${prefix}`
  if (parent.endsWith("/") && prefix.startsWith("/")) return `${parent}${prefix.slice(1)}`
  const separated = prefix.startsWith("/") || parent.endsWith("/")
  return separated ? `${parent}${prefix}` : `${parent}/${prefix}`
}

/**
 * The paths Fastify serves a route at, in the one form routes are declared in: two where its last
 * segment is an optional parameter. `null` where the file does not spell how the path ends, or
 * writes what that form cannot say: a parameter its pattern narrows, text beside one in a segment.
 */
export function routePathsUnder(prefix: string, path: string): string[] | null {
  if (path.endsWith(COMPUTED_TARGET_SEGMENT)) return null
  // A lone `*` matches whatever follows the prefix, its slash included.
  return declaredPaths(joinPath(prefix, path === "*" ? "/*" : path))
}

/** The paths a plugin is mounted at, an unknown prefix where that form cannot say its own. */
export function mountPathsUnder(prefix: string, own: string | null): string[] {
  return declaredPaths(joinPrefix(prefix, own)) ?? [UNKNOWN_HTTP_PREFIX]
}

// What a computed part spells may be any run of segments, so a path is known from the last one on.
function declaredPaths(spelled: string): string[] | null {
  const computed = spelled.lastIndexOf(COMPUTED_TARGET_SEGMENT)
  const written = computed < 0 ? spelled : spelled.slice(computed + COMPUTED_TARGET_SEGMENT.length)
  if (written !== "" && !written.startsWith("/")) return null
  // Fastify gives a brace no meaning, and the shared syntax reads a group in one.
  if (/[{}]/.test(written)) return null
  return routePathsOfPattern([written], { unknownPrefix: computed >= 0 })
}
