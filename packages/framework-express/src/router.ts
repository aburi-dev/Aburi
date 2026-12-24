import {
  asSyntaxNode,
  type CalleeName,
  type ClassifiedFile,
  calledNode,
  calleeLeaf,
  calleeName,
  declaratorValue,
  decodeStringLiteral,
  lastQnameSegment,
  oncePerModule,
  referenceCalls,
  type SyntaxNode,
  splitAliasedImportName,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { ImportEdge } from "@aburi/types"
import { isFunctionLike } from "./ast-helpers"
import { callsRunBy, namesDeclaredBy } from "./function-scope"
import { EXPRESS_MIDDLEWARE_METHOD } from "./middleware"
import { isRouteMethod } from "./routes"

export const EXPRESS_ROUTER_FACTORIES: ReadonlySet<string> = new Set(["Router"])

export type RouterCall = CalleeName

export function extractRouterCall(fullNode: unknown, name: string): RouterCall | null {
  const node = asSyntaxNode(fullNode)
  if (node === null) return null
  // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
  const initializer = declaratorValue(node, lastQnameSegment(name))
  return initializer === null ? null : routerFactoryCall(initializer)
}

/** `value` read through its wrappers, as `declaratorValue` hands it over. */
export function routerFactoryCall(value: SyntaxNode): RouterCall | null {
  if (value.type !== "call_expression") return null
  const callee = calleeName(value)
  return callee !== null && EXPRESS_ROUTER_FACTORIES.has(callee.leaf) ? callee : null
}

export interface ModuleBindings {
  /** Bound to a Router factory's result, as `const api = express.Router()` is. */
  readonly routers: ReadonlySet<string>
  /** Declared as a function or bound to one: a handler the module wrote, so `.use(path, name)` handed it is middleware. */
  readonly functions: ReadonlySet<string>
  /** Bound to an app the `express` import makes, as `const app = express()` is. */
  readonly apps: ReadonlySet<string>
  /** The functions the module calls with each name, as it names them. */
  readonly handedOn: ReadonlyMap<string, readonly string[]>
  /** Every name its statements declare, those above included. */
  readonly declared: ReadonlySet<string>
  /** Bound by `const` to a string: its text where the literal writes it whole, else `null`. */
  readonly strings: ReadonlyMap<string, string | null>
}

/**
 * What the module `node` is written in binds, by its own top-level declarations; an imported name is
 * in no set.
 */
export const moduleBindings: (ctx: ClassifiedFile, node: SyntaxNode) => ModuleBindings =
  oncePerModule((ctx, program) => bindingsOf(program, ctx.imports))

/** What the statements of a module or a function body bind. */
export function bindingsOf(block: SyntaxNode, imports: readonly ImportEdge[]): ModuleBindings {
  const routers = new Set<string>()
  const functions = new Set<string>()
  const apps = new Set<string>()
  const strings = new Map<string, string | null>()
  const factories = expressAppFactories(imports)
  for (const statement of block.namedChildren) {
    const declaration =
      statement?.type === "export_statement"
        ? statement.childForFieldName("declaration")
        : statement
    if (declaration === null || declaration === undefined) continue
    if (declaration.type === "function_declaration") {
      const name = declaration.childForFieldName("name")
      if (name !== null) functions.add(name.text)
      continue
    }
    if (declaration.type !== "lexical_declaration" && declaration.type !== "variable_declaration") {
      continue
    }
    const constant = declaration.childForFieldName("kind")?.text === "const"
    for (const declarator of declaration.namedChildren) {
      if (declarator?.type !== "variable_declarator") continue
      const name = declarator.childForFieldName("name")
      if (name?.type !== "identifier") continue
      const value = declaratorValue(declaration, name.text)
      if (value === null) continue
      if (isFunctionLike(value)) functions.add(name.text)
      else if (routerFactoryCall(value) !== null) routers.add(name.text)
      else if (isAppFactoryCall(value, factories)) apps.add(name.text)
      else if (constant && isStringValue(value)) strings.set(name.text, wholeString(value))
    }
  }
  return {
    routers,
    functions,
    apps,
    strings,
    declared: new Set(namesDeclaredBy(block)),
    handedOn: handedOn(callsRunBy(block)),
  }
}

/** The function each of `calls` calls, as it names it, by each name it is handed. */
function handedOn(calls: readonly SyntaxNode[]): ReadonlyMap<string, readonly string[]> {
  const functions = new Map<string, string[]>()
  for (const call of calls) {
    const callee = calledNode(call)
    const [called] = callee === null ? [] : referenceCalls([callee])
    if (called === undefined || registersOnReceiver(called.target)) continue
    for (const argument of writtenChildren(call.childForFieldName("arguments"))) {
      const { type, text } = unwrapValue(argument)
      if (type === "identifier")
        functions.set(text, [...(functions.get(text) ?? []), called.target])
    }
  }
  return functions
}

// `app.use(api)` mounts what it is handed; a function named `use` or `all` is handed it as any other is.
function registersOnReceiver(target: string): boolean {
  const method = calleeLeaf(target)
  return method !== target && (method === EXPRESS_MIDDLEWARE_METHOD || isRouteMethod(method))
}

/** The local names an import of `express` binds its default export, the app factory, under. */
export function expressAppFactories(imports: readonly ImportEdge[]): ReadonlySet<string> {
  const names = new Set<string>()
  for (const edge of imports) {
    if (edge.dynamic || edge.source !== EXPRESS_SPECIFIER) continue
    if (edge.symbols === "*") {
      if (edge.namespaceBinding !== undefined) names.add(edge.namespaceBinding)
      continue
    }
    for (const raw of edge.symbols) {
      const { imported, local } = splitAliasedImportName(raw)
      if (imported === "default") names.add(local)
    }
  }
  return names
}

const EXPRESS_SPECIFIER = "express"

/** `value` is a call of the app factory an import binds, as `express()` is. */
export function isAppFactoryCall(value: SyntaxNode, factories: ReadonlySet<string>): boolean {
  if (value.type !== "call_expression") return false
  const callee = value.childForFieldName("function")
  return callee?.type === "identifier" && factories.has(callee.text)
}

export function isStringValue(value: SyntaxNode): boolean {
  if (value.type === "string" || value.type === "template_string") return true
  if (value.type !== "binary_expression") return false
  if (value.childForFieldName("operator")?.type !== "+") return false
  const left = value.childForFieldName("left")
  const right = value.childForFieldName("right")
  return [left, right].some((side) => side !== null && isStringValue(unwrapValue(side)))
}

function wholeString(value: SyntaxNode): string | null {
  if (value.type !== "string" && value.type !== "template_string") return null
  const { value: text, whole } = decodeStringLiteral(value)
  return whole ? text : null
}
