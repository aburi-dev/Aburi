import { routePathsOfPattern, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import { pathUnder } from "@aburi/tree-sitter-support"

/**
 * A path as the module writes it, in the router's own syntax: led by `*` and then `/` where the
 * module does not say what it starts with, and null where it says no whole segment of it.
 */
export type WrittenPath = string | null

/** Where something is registered at a path its module does not say. */
export const UNSAID_PATH: string = UNKNOWN_HTTP_PREFIX

/** `path` as the router serves it under `prefix`. */
export function pathWithin(prefix: string, path: WrittenPath): string {
  return pathUnder(prefix, path ?? UNSAID_PATH)
}

/**
 * The paths a router serves one it is given at, in the form routes are declared in: null for one
 * that form has no spelling for, as a parameter narrowed by a pattern.
 */
export function servedPaths(written: string): string[] | null {
  const unknownPrefix = written.startsWith(UNSAID_PATH)
  const said = unknownPrefix ? written.slice(UNSAID_PATH.length) : written
  const pattern = REPLACED_SYNTAX.reduce((path, [older, now]) => path.replace(older, now), said)
  return routePathsOfPattern([pattern], { unknownPrefix })
}

// How the routers before version 13 wrote a wildcard, and how the ones since do.
const REPLACED_SYNTAX: readonly (readonly [RegExp, string])[] = [
  [/(^|\/)\(\.\*\)$/, "$1*"],
  [/\/:(\w+)(?:\+|\(\.[*+]\))$/, "/*$1"],
  [/\/:(\w+)\*$/, "{/*$1}"],
]
