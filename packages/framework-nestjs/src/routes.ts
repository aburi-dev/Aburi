import {
  asSyntaxNode,
  parentNode,
  routePathOfPattern,
  type SyntaxNode,
  writtenChildren,
} from "@aburi/core"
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
 * Each path of the method's class `@Controller` joined with each its route decorator names. A
 * global prefix and URI versioning are set where the app is created, so each is led by a prefix
 * the file does not say.
 */
export function routesOfMethod(
  method: { readonly decorators: readonly Decorator[]; readonly fullNode: unknown },
  names: ImportedBindings,
): RouteDeclaration[] {
  // Decorators apply from the bottom up and each route decorator overwrites the method's path and
  // method, so the topmost is the route NestJS serves.
  const decorator = method.decorators.find((each) =>
    ROUTE_METHODS.has(resolvedName(each, names) ?? ""),
  )
  const verb =
    decorator === undefined ? undefined : ROUTE_METHODS.get(resolvedName(decorator, names) ?? "")
  const paths = decorator === undefined ? null : pathsOf(decorator.arguments[0])
  const prefixes =
    verb === undefined || paths === null ? null : controllerPaths(method.fullNode, names)
  if (verb === undefined || paths === null || prefixes === null) return []
  const routes = new Map<string, RouteDeclaration>()
  for (const prefix of prefixes) {
    for (const path of paths) {
      const route = routePathOfPattern([prefix, path], { unknownPrefix: true })
      if (route !== null) {
        routes.set(route, { kind: "endpoint", protocol: "http", method: verb, path: route })
      }
    }
  }
  return [...routes.values()]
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

/**
 * The paths `@Controller` names on the class the method is declared in, `[""]` where it names none;
 * `null` where no `@Controller` is written there, and NestJS routes nothing to the method.
 */
function controllerPaths(methodNode: unknown, names: ImportedBindings): string[] | null {
  const owner = enclosingClass(asSyntaxNode(methodNode))
  if (owner === null) return null
  for (const decorator of classDecorators(owner)) {
    const written = writtenDecorator(decorator)
    if (written === null || resolvedName(written, names) !== CONTROLLER) continue
    const [argument] = written.arguments
    if (argument === undefined) return [""]
    const value = readWrittenValue(argument)
    if (value.kind !== "object") return pathsOfValue(value) ?? []
    const path = propertiesOf(value.entries).get("path")
    return path === undefined ? [""] : (pathsOfValue(path) ?? [])
  }
  return null
}

const CLASS_TYPES: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "class",
])

function enclosingClass(node: SyntaxNode | null): SyntaxNode | null {
  for (let cursor = node; cursor !== null; cursor = parentNode(cursor)) {
    if (CLASS_TYPES.has(cursor.type)) return cursor
  }
  return null
}

// An exported class carries its decorators on the export statement when they are written ahead of it.
function classDecorators(owner: SyntaxNode): SyntaxNode[] {
  const holder = parentNode(owner)
  const outer = holder?.type === "export_statement" ? writtenChildren(holder) : []
  return [...outer, ...writtenChildren(owner)].filter((child) => child.type === "decorator")
}

/** A class decorator read as the language plugin reads a method's: its name and its arguments' text. */
function writtenDecorator(
  node: SyntaxNode,
): Pick<Decorator, "name" | "qualifier" | "arguments"> | null {
  const [written] = writtenChildren(node)
  const call = written === undefined ? null : throughParentheses(written)
  if (call?.type !== "call_expression") return null
  const callee = call.childForFieldName("function")
  const target = callee === null ? null : throughParentheses(callee)
  if (target === null) return null
  const args = writtenChildren(call.childForFieldName("arguments")).map((arg) => arg.text)
  if (target.type === "identifier") return { name: target.text, arguments: args }
  if (target.type !== "member_expression") return null
  const object = target.childForFieldName("object")
  const property = target.childForFieldName("property")
  if (object === null || property === null) return null
  return { name: property.text, qualifier: object.text, arguments: args }
}

function throughParentheses(node: SyntaxNode): SyntaxNode {
  let cursor = node
  while (cursor.type === "parenthesized_expression") {
    const [inner] = writtenChildren(cursor)
    if (inner === undefined) return cursor
    cursor = inner
  }
  return cursor
}
