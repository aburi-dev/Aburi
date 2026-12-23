import {
  asSyntaxNode,
  type SyntaxNode,
  unwrapValue,
  walkNodes,
  walkReceiverChain,
} from "@aburi/core"
import {
  FUNCTION_SCOPE_TYPES,
  findReturnedJsxElementNames,
  findReturnedValues,
  hasJsxReturn,
  isProviderElementName,
} from "./jsx"

const COMPONENT_VALUE_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
  "class",
  "function_declaration",
  "generator_function_declaration",
  "class_declaration",
])

const COMPONENT_DECLARATION_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
  "class_declaration",
])

/** The gate React itself uses to tell `<Foo />` from an HTML element. */
export function isPascalCase(leaf: string): boolean {
  if (leaf.length === 0) return false
  const first = leaf.charCodeAt(0)
  return first >= 0x41 && first <= 0x5a
}

export function matchesHocNaming(leaf: string): boolean {
  return /^with[A-Z]/.test(leaf)
}

/**
 * What the function's own returns hand back that a HOC's would: `"component"` for a function or a
 * class, written there or declared in the body under the name returned; else `"call"` for a call
 * not made through one of `parameters`, which may give back a component; else `null`.
 */
export function hocReturn(body: unknown, parameters: ReadonlySet<string>): HocReturn | null {
  const node = asSyntaxNode(body)
  if (node === null) return null
  const declared = node.type === "statement_block" ? declarationsIn(node) : new Map()
  let returned: HocReturn | null = null
  for (const written of findReturnedValues(node)) {
    const value = valueOfName(unwrapValue(written), declared)
    if (COMPONENT_VALUE_TYPES.has(value.type)) return "component"
    if (value.type === "call_expression" && !parameters.has(walkReceiverChain(value).root.text)) {
      returned = "call"
    }
  }
  return returned
}

export type HocReturn = "component" | "call"

function valueOfName(value: SyntaxNode, declared: ReadonlyMap<string, SyntaxNode>): SyntaxNode {
  return value.type === "identifier" ? (declared.get(value.text) ?? value) : value
}

// By name, what the body's own declarations bind, a nested function's aside.
function declarationsIn(body: SyntaxNode): Map<string, SyntaxNode> {
  const declared = new Map<string, SyntaxNode>()
  for (const node of walkNodes(body, (at) => at === body || !DECLARES_OWN_NAMES.has(at.type))) {
    if (node === body) continue
    const name = node.childForFieldName("name")
    if (COMPONENT_DECLARATION_TYPES.has(node.type)) {
      if (name !== null) declared.set(name.text, node)
    } else if (node.type === "variable_declarator") {
      const value = node.childForFieldName("value")
      if (name?.type === "identifier" && value !== null) declared.set(name.text, unwrapValue(value))
    }
  }
  return declared
}

const DECLARES_OWN_NAMES: ReadonlySet<string> = new Set([
  ...COMPONENT_DECLARATION_TYPES,
  ...FUNCTION_SCOPE_TYPES,
  "variable_declarator",
])

export function returnsContextProvider(body: unknown): boolean {
  return findReturnedJsxElementNames(body).some(isProviderElementName)
}

export function returnsJsx(body: unknown): boolean {
  return hasJsxReturn(body)
}
