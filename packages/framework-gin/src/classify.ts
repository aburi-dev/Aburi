import { UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import { type Node, typeOf } from "@aburi/go-support"
import {
  aheadOfRoutes,
  aheadUnder,
  asParserNode,
  joinAhead,
  roleClassification,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type {
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { GIN_PREFIX, type GinExtKind } from "./ext-kinds"
import { GIN_MODULE, ginRoleOf, resultTypesOf } from "./gin"
import {
  type Registration,
  type Router,
  type RouterReading,
  readRouters,
  routerHeldBy,
} from "./routers"

/** The frameworks of Go whose registrations read as gin's, so only an import tells them apart. */
const READS_ALIKE: ReadonlySet<string> = new Set(["echo", "fiber"])

const GO_TEST_FILE = /_test\.go$/

/** Reads a Symbol as gin does: an engine, what registers on one, or what one calls. */
export function classifyGinSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asParserNode(symbol.fullNode)
  if (node === null) return null
  switch (symbol.kind) {
    case "variable":
      return variableSymbol(symbol.name, node)
    case "function":
    case "method":
      return handlerSymbol(node) ?? registrarSymbol(node, isWrittenAgainstGin(ctx))
    default:
      return null
  }
}

/**
 * Whether a value nothing in the file types may be read as an engine by what is called on it: the
 * file imports gin, or its Component names no framework gin's registrations could be another's of.
 * A test calls the server's routes, with clients whose methods are named alike.
 */
function isWrittenAgainstGin({ file, imports, component }: FrameworkClassifyContext): boolean {
  if (GO_TEST_FILE.test(file.path)) return false
  if (imports.some(({ source }) => source === GIN_MODULE)) return true
  const frameworks = component?.frameworks ?? []
  return frameworks.includes("gin") && !frameworks.some((other) => READS_ALIKE.has(other))
}

function variableSymbol(name: string, spec: Node): SymbolClassification | null {
  const role = routerHeldBy(name, spec)
  if (role === null) return null
  return roleClassification({ extKind: extKindOf(role), evidence: [name], confidence: "high" })
}

/** A function gin calls with a request, or one that gives such a function. */
function handlerSymbol(definition: Node): SymbolClassification | null {
  const [result, ...others] = resultTypesOf(definition)
  const evidence = takesContextAlone(definition)
    ? "gin.Context"
    : result != null && others.length === 0 && ginRoleOf(result) === "handler"
      ? "gin.HandlerFunc"
      : null
  if (evidence === null) return null
  return roleClassification({
    extKind: extKindOf(takesHandler(definition) || handsOn(definition) ? "middleware" : "handler"),
    evidence: [evidence],
    confidence: "high",
  })
}

function takesContextAlone(definition: Node): boolean {
  const parameters = definition.childForFieldName("parameters")
  const [only, ...more] = parameters === null ? [] : writtenChildren(parameters)
  const type = only?.childForFieldName("type")
  if (more.length > 0 || type === null || type === undefined) return false
  return ginRoleOf(type) === "context" && definition.childForFieldName("result") === null
}

/** Whether a function is given a handler, as one that wraps it is. */
function takesHandler(definition: Node): boolean {
  const parameters = definition.childForFieldName("parameters")
  return (parameters === null ? [] : writtenChildren(parameters)).some((parameter) => {
    const type = parameter.childForFieldName("type")
    return type !== null && ginRoleOf(type) === "handler"
  })
}

/** Whether a function hands the request on to the handlers after it, with `c.Next()`. */
function handsOn(definition: Node): boolean {
  const body = definition.childForFieldName("body")
  for (const node of body === null ? [] : walkDescendants(body)) {
    if (node.type !== "selector_expression") continue
    if (node.childForFieldName("field")?.text !== "Next") continue
    const operand = node.childForFieldName("operand")
    const type = operand === null ? null : typeOf(operand)
    if (type !== null && ginRoleOf(type) === "context") return true
  }
  return false
}

/** A function that registers on engines or groups: what it registers, within the one it stands for. */
function registrarSymbol(definition: Node, guesses: boolean): SymbolClassification | null {
  const reading = readRouters(definition, guesses)
  const { registered, makes } = reading
  if (registered.length === 0 && makes === null) return null
  const routersOf = registered.flatMap(routersIn)
  const isHanded = routersOf.some((router) => router.isHanded)
  const placed = (router: Router, path: string | null): string | null => {
    if (path === null || !isHanded || router.isHanded) return path
    // The one scope the function has is under the group it is handed, and an engine is not.
    return path.startsWith(UNKNOWN_HTTP_PREFIX) ? path : `${UNKNOWN_HTTP_PREFIX}${path}`
  }
  const routes: RouteDeclaration[] = [
    { kind: "scope", protocol: "http", ...(isHanded ? {} : { root: true }) },
    ...registered.flatMap((each) => routesOf(each, placed)),
  ]
  const isGuess = routersOf.length > 0 && routersOf.every((router) => router.isGuessed)
  return roleClassification({
    extKind: extKindOf(makes === null ? "registrar" : "factory"),
    evidence: evidenceOf(reading),
    confidence: isGuess ? "medium" : "high",
    ahead: joinAhead(
      registered.map((each) =>
        each.kind === "route"
          ? aheadOfRoutes(each.ahead, each.methods, placed(each.router, each.path))
          : aheadUnder(each.ahead, placedAlike(each, placed)),
      ),
    ),
    routes,
  })
}

type Placing = (router: Router, path: string | null) => string | null

function routesOf(each: Registration, placed: Placing): RouteDeclaration[] {
  if (each.kind === "use") return []
  if (each.kind === "handed") {
    const { target: name, ...receiver } = each.to
    const path = placedAlike(each, placed)
    return [{ kind: "mount", protocol: "http", path, name, ...receiver }]
  }
  const path = placed(each.router, each.path)
  if (path === null) return []
  const { target: handler, ...receiver } = each.handler ?? {}
  return each.methods.map((method) => ({
    kind: "endpoint",
    protocol: "http",
    method,
    path,
    ...(handler === undefined ? {} : { handler, ...receiver }),
  }))
}

function routersIn(each: Registration): readonly Router[] {
  return each.kind === "handed" ? each.routers : [each.router]
}

/** Where the routers of one registration are, where that is one place. */
function placedAlike(each: Registration, placed: Placing): string {
  const [path, ...others] = new Set(routersIn(each).map((router) => placed(router, router.path)))
  return others.length > 0 ? UNKNOWN_HTTP_PREFIX : (path ?? UNKNOWN_HTTP_PREFIX)
}

function evidenceOf({ registered, makes }: RouterReading): string[] {
  if (makes !== null) return [`makes:${makes}`]
  const shown = registered.flatMap((each) => (each.kind === "handed" ? [] : [each.shown]))
  if (shown.length > 0) return shown
  return registered.flatMap((each) => (each.kind === "handed" ? [`hands:${each.to.target}`] : []))
}

function extKindOf(role: string): GinExtKind {
  return `${GIN_PREFIX}:${role}` as GinExtKind
}
