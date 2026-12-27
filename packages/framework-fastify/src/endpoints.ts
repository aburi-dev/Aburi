import { loadedModule, referenceCalls, type SyntaxNode } from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT, type MountDeclaration, type RouteDeclaration } from "@aburi/types"
import { mountPathsUnder, routePathsUnder } from "./paths"
import type { Names, RouteReading } from "./registrations"

/** Where a body's routes are declared: in the scope of a Symbol, under a prefix within it. */
export interface Place {
  /** The name the module binds the instance to, or `undefined` for the declaring Symbol's own scope. */
  readonly on: string | undefined
  readonly prefix: string
}

const ALL_METHODS = "all"
const ANY_METHOD = "*"

/** The endpoints a route is served as; none where the file does not spell its path or its method. */
export function endpointsOf(route: RouteReading, place: Place): RouteDeclaration[] {
  const paths = routePathsUnder(place.prefix, route.path) ?? []
  return route.methods
    .filter((method) => method !== COMPUTED_TARGET_SEGMENT)
    .flatMap((method) =>
      paths.map((path) => ({
        kind: "endpoint" as const,
        protocol: "http" as const,
        method: method === ALL_METHODS ? ANY_METHOD : method.toUpperCase(),
        path,
        ...scopeOf(place),
      })),
    )
}

/** The mounts of a plugin registered by reference under its own prefix. */
export function mountsOf(
  plugin: SyntaxNode,
  prefix: string | null,
  place: Place,
  names: Names,
): RouteDeclaration[] {
  const paths = mountPathsUnder(place.prefix, prefix)
  return mountedBy(plugin, names).flatMap((mounted) =>
    paths.map((path) => ({
      kind: "mount" as const,
      protocol: "http" as const,
      path,
      ...scopeOf(place),
      ...mounted,
    })),
  )
}

function mountedBy(
  plugin: SyntaxNode,
  names: Names,
): readonly Pick<MountDeclaration, "name" | "module">[] {
  const loaded = loadedModule(plugin)
  // Handed a whole module, Fastify takes its default export where it has one.
  if (loaded?.name === "") return [loaded, { ...loaded, name: "default" }]
  if (loaded !== null) return [loaded]
  return referenceCalls([plugin]).flatMap(({ target: name }) =>
    names.isLocal(name.split(".", 1)[0] ?? name) ? [] : [{ name }],
  )
}

function scopeOf({ on }: Place): { readonly on?: string } {
  return on === undefined ? {} : { on }
}
