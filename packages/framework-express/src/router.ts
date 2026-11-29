import {
  asSyntaxNode,
  type CalleeName,
  calleeName,
  declaratorValue,
  lastQnameSegment,
  type SyntaxNode,
} from "@aburi/core"
import { isFunctionLike } from "./ast-helpers"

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
}

/** Only the module's own top-level declarations; an imported name is in neither set. */
export function moduleBindings(node: SyntaxNode): ModuleBindings {
  const routers = new Set<string>()
  const functions = new Set<string>()
  for (const statement of moduleRoot(node).namedChildren) {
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
    for (const declarator of declaration.namedChildren) {
      if (declarator?.type !== "variable_declarator") continue
      const name = declarator.childForFieldName("name")
      if (name?.type !== "identifier") continue
      const value = declaratorValue(declaration, name.text)
      if (value === null) continue
      if (isFunctionLike(value)) functions.add(name.text)
      else if (routerFactoryCall(value) !== null) routers.add(name.text)
    }
  }
  return { routers, functions }
}

function moduleRoot(node: SyntaxNode): SyntaxNode {
  let cursor = node
  for (;;) {
    const parent = "parent" in cursor ? asSyntaxNode(cursor.parent) : null
    if (parent === null) return cursor
    cursor = parent
  }
}
