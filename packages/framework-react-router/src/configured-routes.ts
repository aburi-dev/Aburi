import { compareCodeUnit, type SyntaxNode } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { configuredGlobs } from "./flat-routes"
import { pathUnder, type Written, type WrittenFileRoutes, writtenRoutes } from "./route-config"

/**
 * What the route config at `program` routes: each path with the modules a request to it goes
 * through, the outermost layout first, each directory of file routes, and each entry the plugin
 * cannot read. In the order of the paths, as React Router ranks routes by them and not by their
 * place in the config.
 */
export function configuredRoutes(program: SyntaxNode): string[] {
  const entries: string[] = []
  const add = (route: Written, parent: string | null, through: readonly string[]): void => {
    if (route.kind !== "route") {
      const base = pathUnder(parent, route.base)
      entries.push(
        route.kind === "unread"
          ? [entryLead("routes", base), ...through, route.name].join(" ")
          : [entryLead("flatRoutes", base), ...through, fileRoutesText(route)].join(" "),
      )
      return
    }
    const path = pathUnder(parent, route.path)
    const modules = [...through, route.file ?? COMPUTED_TARGET_SEGMENT]
    if (route.path !== undefined || route.index) {
      entries.push([entryLead(route.index ? "index" : "route", path), ...modules].join(" "))
    }
    for (const child of route.children) add(child, path, modules)
  }
  for (const route of writtenRoutes(program).value) add(route, "", [])
  return entries.sort(compareCodeUnit)
}

function fileRoutesText({ directory, ignored }: WrittenFileRoutes): string {
  if (ignored === null) return `${directory} except ${COMPUTED_TARGET_SEGMENT}`
  const globs = configuredGlobs(ignored)
  return globs.length === 0
    ? directory
    : `${directory} except ${globs.map((glob) => JSON.stringify(glob)).join(", ")}`
}

function entryLead(kind: string, path: string | null): string {
  return JSON.stringify(`${kind} ${path === null ? COMPUTED_TARGET_SEGMENT : `/${path}`}`)
}
