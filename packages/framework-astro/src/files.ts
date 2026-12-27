import { projectRoot, routePathsOfSegments } from "@aburi/core"
import { pathWithin } from "@aburi/javascript-support"
import type { FrameworkClassifyContext } from "@aburi/types"

export type AstroFile =
  /** A module under `src/pages`, by the segments its directories and its name spell. */
  | { readonly kind: "endpoint"; readonly segments: readonly string[] }
  | { readonly kind: "middleware" }
  | { readonly kind: "actions" }

const ENDPOINT_MODULE = /^(.+)\.[jt]s$/
const MIDDLEWARE_MODULE = /^src\/middleware(?:\/index)?\.(?:[cm]?[jt]s|[jt]sx)$/
const ACTIONS_MODULE = /^src\/actions(?:\/index)?\.m?[jt]s$/
const PAGES = "src/pages/"

/** The directory of the Astro project a file belongs to, workspace-relative (`.` for the root). */
export function projectDirectory(
  ctx: Pick<FrameworkClassifyContext, "component" | "nearestPackage">,
): string {
  return projectRoot(ctx.component, ctx.nearestPackage, ["src"])
}

/** What Astro reads the module at `path` as, in the project at `project`; null for any other. */
export function recognizeAstroFile(path: string, project: string): AstroFile | null {
  const relative = pathWithin(project, path)
  if (relative === null) return null
  if (MIDDLEWARE_MODULE.test(relative)) return { kind: "middleware" }
  if (ACTIONS_MODULE.test(relative)) return { kind: "actions" }
  if (!relative.startsWith(PAGES) || relative.endsWith(".d.ts")) return null
  const directories = relative.slice(PAGES.length).split("/")
  const name = ENDPOINT_MODULE.exec(directories.pop() ?? "")?.[1]
  if (name === undefined || [...directories, name].some(isLeftOut)) return null
  return { kind: "endpoint", segments: name === "index" ? directories : [...directories, name] }
}

/** Astro serves nothing under a name that opens with `_`, nor under a hidden one but `.well-known`. */
function isLeftOut(name: string): boolean {
  return name.startsWith("_") || (name.startsWith(".") && name !== ".well-known")
}

const REST = /^\[\.{3}([\w$]+)]$/
const PARAMETER = /^\[([\w$]+)]$/
const NOT_LITERAL = /[[\]{}*?#]/

/**
 * The path a request reaches an endpoint at, in the form routes are declared in. Null for one that
 * form cannot say: a parameter beside text in a segment, as `[id].json` holds, or a rest parameter
 * before the last segment.
 */
export function servedPath(segments: readonly string[]): string | null {
  const served = segments.map((segment, index) => {
    const rest = REST.exec(segment)?.[1]
    if (rest !== undefined) return index === segments.length - 1 ? `{${rest}...}` : null
    const parameter = PARAMETER.exec(segment)?.[1]
    if (parameter !== undefined) return `{${parameter}}`
    return NOT_LITERAL.test(segment) ? null : segment
  })
  if (!served.every((text) => text !== null)) return null
  return routePathsOfSegments(served.map((text) => ({ text, optional: false })))?.[0] ?? null
}
