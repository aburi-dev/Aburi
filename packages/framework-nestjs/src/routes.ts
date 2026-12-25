import { type RoutePatternOptions, routePathsOfPattern } from "@aburi/core"
import type { Decorator, RouteDeclaration } from "@aburi/types"
import { type ImportedBindings, resolveDecoratorName } from "./imports"
import { propertiesOf, readWrittenValue, type WrittenValue } from "./written-value"

const CONTROLLER = "Controller"

/** The method each route decorator answers; `*` for every one. */
const ROUTE_METHODS: ReadonlyMap<string, string> = new Map([
  ["Get", "GET"],
  ["Post", "POST"],
  ["Put", "PUT"],
  ["Delete", "DELETE"],
  ["Patch", "PATCH"],
  ["Options", "OPTIONS"],
  ["Head", "HEAD"],
  ["Search", "SEARCH"],
  ["All", "*"],
  ["Sse", "GET"],
])

/**
 * Each path the method's route decorator names, served by every controller that has the method, as
 * NestJS routes what a controller inherits.
 */
export function routesOfMethod(
  method: { readonly decorators: readonly Decorator[] },
  names: ImportedBindings,
): RouteDeclaration[] {
  // Decorators apply from the bottom up and each route decorator overwrites the method's path and
  // method, so the topmost is the route NestJS serves.
  for (const decorator of method.decorators) {
    const verb = ROUTE_METHODS.get(resolvedName(decorator, names) ?? "")
    if (verb === undefined) continue
    return routePaths(pathsOf(decorator.arguments[0]) ?? []).map((path) => ({
      kind: "endpoint",
      protocol: "http",
      method: verb,
      path,
      member: true,
    }))
  }
  return []
}

/**
 * Where a class's `@Controller` serves its routes. A global prefix and URI versioning are set where
 * the app is created, so each path is led by a prefix the file does not say.
 */
export function placeOfController(
  controller: { readonly decorators: readonly Decorator[] },
  names: ImportedBindings,
): RouteDeclaration[] {
  const decorator = controller.decorators.find((each) => resolvedName(each, names) === CONTROLLER)
  if (decorator === undefined) return []
  const at = routePaths(controllerPaths(decorator.arguments[0]), { unknownPrefix: true })
  return at.length === 0 ? [] : [{ kind: "scope", protocol: "http", at }]
}

function routePaths(written: readonly string[], options: RoutePatternOptions = {}): string[] {
  return [...new Set(written.flatMap((path) => routePathsOfPattern([path], options) ?? []))]
}

function resolvedName(
  decorator: Pick<Decorator, "name" | "qualifier">,
  names: ImportedBindings,
): string | null {
  return resolveDecoratorName(decorator, names)?.canonical ?? null
}

// `@Get()` serves the controller's own path, and an array serves each path it holds.
function pathsOf(argument: string | undefined): string[] | null {
  if (argument === undefined) return [""]
  return pathsOfValue(readWrittenValue(argument))
}

function pathsOfValue(value: WrittenValue): string[] | null {
  if (value.kind === "string") return [value.value]
  if (value.kind !== "array") return null
  const paths = value.elements.map((element) => (element.kind === "string" ? element.value : null))
  return paths.every((path) => path !== null) ? paths : null
}

/** The paths `@Controller` names, the root where it names none; none it does not spell. */
function controllerPaths(argument: string | undefined): string[] {
  if (argument === undefined) return [""]
  const value = readWrittenValue(argument)
  if (value.kind !== "object") return pathsOfValue(value) ?? []
  const path = propertiesOf(value.entries).get("path")
  return path === undefined ? [""] : (pathsOfValue(path) ?? [])
}
