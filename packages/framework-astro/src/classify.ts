import {
  asSyntaxNode,
  compareCodeUnit,
  declaratorValue,
  exportNames,
  heldValue,
  lastQnameSegment,
  moduleRoot,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  wrappingOf,
  writtenChildren,
} from "@aburi/core"
import {
  annotatedType,
  type Composition,
  composedIn,
  declaratorOf,
  derivedByEntry,
  dottedName,
  exportedRoutes,
  followedValue,
  moduleValuesOf,
  typedMiddleware,
  wrappingOfExport,
} from "@aburi/javascript-support"
import type {
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
  SymbolKind,
} from "@aburi/types"
import { type ActionEntry, type ActionsObject, readAction, readActions } from "./actions"
import { type AstroFile, projectDirectory, recognizeAstroFile, servedPath } from "./files"
import { type AstroExportRole, type AstroNames, astroNamesOf } from "./library"
import { ASTRO_PREFIX, type AstroExtKind } from "./manifest"
import { type AstroRole, EVERY_METHOD, endpointExportRole, VALUE_ROLES } from "./roles"

type Candidate = SymbolCandidate<OpaqueAstNode>

/** A function the language plugin cannot see to be one (a wrapper's result) is a `const`; Astro calls it all the same. */
const CALLED_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["function", "const"])
const VALUE_KINDS: ReadonlySet<SymbolKind> = new Set<SymbolKind>(["const", "variable"])

const ACTIONS_PATH = "/_actions/"

export function classifyAstroSymbol(
  symbol: Candidate,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const file = recognizeAstroFile(symbol.source.file, projectDirectory(ctx))
  const exported = file === null ? null : classifyExport(symbol, file, ctx)
  return exported ?? classifyDefinition(symbol, ctx)
}

/** What Astro reads by its export's name from a module at a place of its own. */
function classifyExport(
  symbol: Candidate,
  file: AstroFile,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const names = exportNames(symbol)
  switch (file.kind) {
    case "endpoint":
      return classifyEndpointExport(symbol, names, file.segments)
    case "middleware":
      if (!names.includes("onRequest") || !takes("middleware", symbol.kind)) return null
      return classified("middleware", middlewareOf(symbol, astroNamesOf(ctx)))
    case "actions":
      if (!names.includes("server") || !takes("actions", symbol.kind)) return null
      return classifyServer(symbol, astroNamesOf(ctx))
  }
}

function classifyEndpointExport(
  symbol: Candidate,
  names: readonly string[],
  segments: readonly string[],
): SymbolClassification | null {
  const exported = names.flatMap((name) => {
    const role = endpointExportRole(name)
    return role === null || !takes(role, symbol.kind) ? [] : [{ name, role }]
  })
  const role = exported[0]?.role
  if (role === undefined) return null
  const taken = exported.filter((entry) => entry.role === role).map(({ name }) => name)
  const path = servedPath(segments)
  const wrapping = VALUE_ROLES.has(role) ? null : wrappingOfExport(symbol)
  return classified(role, {
    evidence: role === "static-paths" ? [] : taken,
    beside: [`route-path:${derivedByEntry(`/${segments.join("/")}`)}`],
    ahead: wrapping?.names ?? [],
    calls: wrapping?.calls ?? [],
    routes: role === "endpoint" && path !== null ? exportedRoutes([path], taken, EVERY_METHOD) : [],
  })
}

/** What the site's middleware runs: those `sequence` composes, or what the one it is goes through. */
function middlewareOf(symbol: Candidate, names: AstroNames): Pick<Reading, "ahead" | "calls"> {
  const value = initializerOf(symbol)
  const running =
    (value === null ? null : (composedBySequence(value, names) ?? definedBy(value, names))) ??
    wrappingOfExport(symbol)
  return { ahead: running.names, calls: running.calls }
}

/** What the function `defineMiddleware` is handed goes through; null for a value it does not make. */
function definedBy(value: SyntaxNode, names: AstroNames): Composition | null {
  const call = heldValue(value)
  if (call.type !== "call_expression" || calleeRole(call, names) !== "middleware-definer")
    return null
  const [middleware] = writtenChildren(call.childForFieldName("arguments"))
  const wrapping = middleware === undefined ? null : wrappingOf(middleware)
  return {
    names: wrapping?.names ?? [],
    calls: [...referenceCalls([value]), ...(wrapping?.calls ?? [])],
  }
}

function composedBySequence(value: SyntaxNode, names: AstroNames): Composition | null {
  return composedIn(value, (call) => calleeRole(call, names) === "composer")
}

function classifyServer(symbol: Candidate, names: AstroNames): SymbolClassification {
  const object = actionsObjectOf(symbol, names) ?? { entries: [], calls: [] }
  const routes = object.entries.flatMap(({ name, isNamed, action }): RouteDeclaration[] => {
    if (action === null || !isNamed) return []
    const { handler } = action
    const path = `${ACTIONS_PATH}${name}`
    return [
      {
        kind: "endpoint",
        protocol: "http",
        method: "POST",
        path,
        ...(handler === null ? {} : { handler }),
      },
    ]
  })
  return classifyActions(
    object,
    routes.length === 0 ? [] : [{ kind: "scope", protocol: "http", root: true }, ...routes],
  )
}

function classifyActions(
  { entries, calls }: ActionsObject,
  routes: readonly RouteDeclaration[] = [],
): SymbolClassification {
  return classified("actions", {
    beside: entries.map(({ name }) => `${extKind("action")}:${derivedByEntry(name)}`),
    ahead: wrappersByAction(entries),
    calls,
    routes,
  })
}

/** By name, as Astro looks an action up, whatever the order the object writes them in. */
function wrappersByAction(entries: readonly ActionEntry[]): string[] {
  return entries
    .toSorted((a, b) => compareCodeUnit(a.name, b.name))
    .flatMap(({ name, action }) => (action?.wrappers ?? []).map((wrapper) => `${name}:${wrapper}`))
}

/** What the object a Symbol holds hands over, followed through the module's names; null for no object. */
function actionsObjectOf(symbol: Candidate, names: AstroNames): ActionsObject | null {
  const value = initializerOf(symbol)
  if (value === null) return null
  const values = moduleValuesOf(moduleRoot(value))
  const held = followedValue(value, values, new Set([symbol.name]))
  return held?.value.type === "object"
    ? readActions(held.value, values, names, held.following)
    : null
}

/** A middleware or an action a module makes for `onRequest` or `server` to hold. */
function classifyDefinition(
  symbol: Candidate,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const names = astroNamesOf(ctx)
  const node = asSyntaxNode(symbol.fullNode)
  if (!names.isImported || node === null) return null
  if (symbol.kind === "function") {
    const type = typedMiddleware(node, names)
    return type === null ? null : classified("middleware-definition", { evidence: [type] })
  }
  if (symbol.kind !== "const") return null
  const value = initializerOf(symbol)
  const made =
    value?.type === "call_expression"
      ? (classifyMiddleware(value, names) ?? classifyAction(value, names))
      : null
  // What it is made of says more than the type it is given.
  if (made !== null) return made
  const type = annotatedType(declaratorOf(node, lastQnameSegment(symbol.name)))
  if (type !== null && names.roleNamed(type) === "middleware-type") {
    return classified("middleware-definition", { evidence: [type] })
  }
  if (value?.type !== "object") return null
  const object = actionsObjectOf(symbol, names)
  const holdsActions = object?.entries.some(({ action }) => action?.isDefined === true)
  return object !== null && holdsActions === true ? classifyActions(object) : null
}

/** The middleware a call of one of Astro's own functions makes. */
function classifyMiddleware(call: SyntaxNode, names: AstroNames): SymbolClassification | null {
  const callee = call.childForFieldName("function")
  const maker = callee === null ? null : dottedName(callee)
  if (maker === null) return null
  switch (names.roleNamed(maker)) {
    case "middleware-definer": {
      const defined = definedBy(call, names)
      return classified("middleware-definition", {
        evidence: [maker],
        ahead: defined?.names ?? [],
        calls: defined?.calls ?? [],
      })
    }
    case "composer": {
      const composed = composedBySequence(call, names)
      return classified("middleware-definition", {
        evidence: [maker],
        ahead: composed?.names ?? [],
        calls: composed?.calls ?? [],
      })
    }
    default:
      return null
  }
}

function classifyAction(call: SyntaxNode, names: AstroNames): SymbolClassification | null {
  const action = readAction(call, moduleValuesOf(moduleRoot(call)), names)
  return action === null
    ? null
    : classified("action", { ahead: action.wrappers, calls: action.calls })
}

function calleeRole(call: SyntaxNode, names: AstroNames): AstroExportRole | null {
  const callee = call.childForFieldName("function")
  return callee === null ? null : names.roleOf(callee)
}

function initializerOf(symbol: Candidate): SyntaxNode | null {
  const statement = asSyntaxNode(symbol.fullNode)
  const value =
    statement === null ? null : declaratorValue(statement, lastQnameSegment(symbol.name))
  return value === null ? null : unwrapValue(value)
}

function takes(role: AstroRole, kind: SymbolKind): boolean {
  return (VALUE_ROLES.has(role) ? VALUE_KINDS : CALLED_KINDS).has(kind)
}

function extKind(role: AstroRole): AstroExtKind {
  return `${ASTRO_PREFIX}:${role}`
}

interface Reading {
  /** What names the Symbol in its role: the exports taken, or what makes it. */
  readonly evidence: readonly string[]
  /** Entries of `derivedBy` beside the role's own. */
  readonly beside: readonly string[]
  readonly ahead: readonly string[]
  readonly calls: readonly FrameworkCall[]
  readonly routes: readonly RouteDeclaration[]
}

function classified(role: AstroRole, reading: Partial<Reading>): SymbolClassification {
  const { evidence = [], beside = [], ahead = [], calls = [], routes = [] } = reading
  const own =
    evidence.length === 0 ? [extKind(role)] : evidence.map((shown) => `${extKind(role)}:${shown}`)
  return {
    extKind: extKind(role),
    derivedBy: [...own, ...beside].join(";"),
    ...(ahead.length === 0 ? {} : { middleware: ahead }),
    ...(calls.length === 0 ? {} : { calls }),
    ...(routes.length === 0 ? {} : { routes }),
  }
}
