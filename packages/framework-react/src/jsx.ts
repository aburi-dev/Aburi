import {
  asSyntaxNode,
  findNamedChildOfType,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { ImportEdge } from "@aburi/types"
import { isReactOrDomBinding } from "./imports"

const JSX_NODE_TYPES: ReadonlySet<string> = new Set([
  "jsx_element",
  "jsx_self_closing_element",
  "jsx_fragment",
  "jsx_opening_element",
])

const JSX_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  "jsx_element",
  "jsx_self_closing_element",
  "jsx_fragment",
])

/** Node types that open a new function scope: a nested arrow's return is not the enclosing body's. */
export const FUNCTION_SCOPE_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "generator_function_declaration",
  "generator_function",
  "method_definition",
])

const FALLBACK_OPERATORS: ReadonlySet<string> = new Set(["||", "??"])

/**
 * Whether the function hands back what React renders: an element or a fragment, an array of them,
 * `children` or `props.children`, a React element factory's call, or what a function the body
 * calls, or hands to `.map` / `.flatMap` / `useMemo`, hands back. It is read through conditionals,
 * `&&` / `||` / `??`, and the names the function and those around it bind. A factory is React's
 * where its head is `React`, `ReactDOM` or a name `imports` binds from either.
 */
export function hasJsxReturn(body: unknown, imports: readonly ImportEdge[] = []): boolean {
  const node = asSyntaxNode(body)
  if (node === null) return false
  return returnsRendered([node], { imports, seen: new Map() })
}

/** Whether JSX is written anywhere under `node`, a nested function's included. */
export function containsJsx(node: unknown): boolean {
  const syntax = asSyntaxNode(node)
  return syntax !== null && findFirstJsxDescendant(syntax) !== null
}

/** The values the function's own `return`s hand back. */
export function findReturnedValues(body: unknown): SyntaxNode[] {
  const node = asSyntaxNode(body)
  if (node === null) return []
  // A concise arrow's body is the value it returns.
  if (node.type !== "statement_block") return [node]
  const values: SyntaxNode[] = []
  collectReturnedValues(node, values)
  return values
}

export function findReturnedJsxElementNames(body: unknown): string[] {
  const elements: SyntaxNode[] = []
  for (const value of findReturnedValues(body)) collectReturnedElements(value, elements)
  return elements.map(jsxElementName).filter((name) => name !== null)
}

export function findReturnedJsxElementName(body: unknown): string | null {
  return findReturnedJsxElementNames(body)[0] ?? null
}

export function isProviderElementName(name: string | null): boolean {
  if (name === null || name === "") return false
  const dot = name.lastIndexOf(".")
  if (dot < 0) return false
  return name.slice(dot + 1) === "Provider"
}

const ELEMENT_FACTORIES: ReadonlySet<string> = new Set([
  "createElement",
  "cloneElement",
  "createPortal",
])

/** Calls whose result is what a function argument of theirs hands back, element for element. */
const CALLBACK_RESULT_CALLS: ReadonlySet<string> = new Set(["map", "flatMap", "useMemo"])

const FUNCTION_VALUE_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "function_declaration",
])

const FACTORY_NAMESPACES: ReadonlySet<string> = new Set(["React", "ReactDOM"])

/**
 * The function bodies a name may be looked up in, innermost first: the body read, then the bodies
 * of the functions it was reached from.
 */
type Scopes = readonly SyntaxNode[]

interface Reading {
  readonly imports: readonly ImportEdge[]
  /**
   * By the scope binding them, the names read so far, so that a name bound to itself, or functions
   * calling each other, end. The scope reached from is passed on as is, so it keys the map.
   */
  readonly seen: Map<SyntaxNode, Set<string>>
}

function returnsRendered(scopes: Scopes, reading: Reading): boolean {
  const [body] = scopes
  if (body === undefined) return false
  return findReturnedValues(body).some((value) => rendersElement(value, scopes, reading))
}

function rendersElement(expression: SyntaxNode, scopes: Scopes, reading: Reading): boolean {
  const value = unwrapValue(expression)
  if (JSX_ELEMENT_TYPES.has(value.type)) return true
  switch (value.type) {
    case "array":
      return writtenChildren(value).some((element) => rendersElement(element, scopes, reading))
    case "spread_element": {
      const [spread] = writtenChildren(value)
      return spread !== undefined && rendersElement(spread, scopes, reading)
    }
    case "identifier":
      return rendersBinding(value.text, scopes, reading)
    case "member_expression":
      return isPropsChildren(value, scopes)
    case "call_expression":
      return rendersCall(value, scopes, reading)
    default:
      return branchesOf(value).some(
        (branch) => branch !== null && rendersElement(branch, scopes, reading),
      )
  }
}

// `children` a parameter or a prop binds is whatever the caller rendered.
function rendersBinding(name: string, scopes: Scopes, reading: Reading): boolean {
  const bound = lookUp("value", name, scopes, reading)
  if (bound === null) return false
  if (bound.values.length === 0) return name === "children"
  return bound.values.some((value) => rendersElement(value, bound.scopes, reading))
}

// A `props` no body binds is the parameter, and its `children` what the caller rendered. Any other
// object's `children` may be a tree's nodes.
function isPropsChildren(member: SyntaxNode, scopes: Scopes): boolean {
  if (member.childForFieldName("property")?.text !== "children") return false
  const object = member.childForFieldName("object")
  if (object === null) return false
  const target = unwrapValue(object)
  return (
    target.type === "identifier" &&
    target.text === "props" &&
    scopes.every((scope) => boundValues("props", scope).length === 0)
  )
}

function rendersCall(call: SyntaxNode, scopes: Scopes, reading: Reading): boolean {
  const written = call.childForFieldName("function")
  if (written === null) return false
  const callee = unwrapValue(written)
  const leaf =
    callee.type === "member_expression"
      ? callee.childForFieldName("property")?.text
      : callee.type === "identifier"
        ? callee.text
        : undefined
  if (leaf === undefined) return false
  if (ELEMENT_FACTORIES.has(leaf) && isReactFactory(callee, reading.imports)) return true
  if (CALLBACK_RESULT_CALLS.has(leaf)) {
    return writtenChildren(call.childForFieldName("arguments")).some((arg) =>
      functionsOf(arg, scopes, reading).some((inner) => returnsRendered(inner, reading)),
    )
  }
  if (callee.type !== "identifier") return false
  return functionsOf(callee, scopes, reading).some((inner) => returnsRendered(inner, reading))
}

function isReactFactory(callee: SyntaxNode, imports: readonly ImportEdge[]): boolean {
  if (callee.type === "identifier") return isReactOrDomBinding(imports, callee.text)
  const object = callee.childForFieldName("object")
  if (object === null) return false
  const head = unwrapValue(object)
  return (
    head.type === "identifier" &&
    (FACTORY_NAMESPACES.has(head.text) || isReactOrDomBinding(imports, head.text))
  )
}

/** The scopes of each function `expression` is, or a name it is bound to: its body first. */
function functionsOf(expression: SyntaxNode, scopes: Scopes, reading: Reading): Scopes[] {
  const value = unwrapValue(expression)
  if (FUNCTION_VALUE_TYPES.has(value.type)) {
    const body = value.childForFieldName("body")
    return body === null ? [] : [[body, ...scopes]]
  }
  if (value.type !== "identifier") return []
  const bound = lookUp("function", value.text, scopes, reading)
  if (bound === null) return []
  return bound.values.flatMap((inner) => functionsOf(inner, bound.scopes, reading))
}

interface Bound {
  readonly values: readonly SyntaxNode[]
  /** The scopes from the one that binds the name outward. */
  readonly scopes: Scopes
}

/** What the innermost scope binding `name` gives it; null where that binding is being or was read. */
function lookUp(
  role: "value" | "function",
  name: string,
  scopes: Scopes,
  reading: Reading,
): Bound | null {
  for (const [index, scope] of scopes.entries()) {
    const values = boundValues(name, scope)
    if (values.length === 0) continue
    const read = reading.seen.get(scope) ?? new Set<string>()
    const key = `${role}:${name}`
    if (read.has(key)) return null
    reading.seen.set(scope, read.add(key))
    return { values, scopes: scopes.slice(index) }
  }
  return { values: [], scopes: [] }
}

/** What the body's own declarators, assignments and function declarations give `name`. */
function boundValues(name: string, node: SyntaxNode, into: SyntaxNode[] = []): SyntaxNode[] {
  for (const child of node.namedChildren) {
    if (child === null) continue
    if (child.type === "function_declaration") {
      if (child.childForFieldName("name")?.text === name) into.push(child)
      continue
    }
    if (FUNCTION_SCOPE_TYPES.has(child.type)) continue
    if (child.type === "variable_declarator" || child.type === "assignment_expression") {
      const target = child.childForFieldName(child.type === "variable_declarator" ? "name" : "left")
      const value = child.childForFieldName(
        child.type === "variable_declarator" ? "value" : "right",
      )
      if (target?.type === "identifier" && target.text === name && value !== null) into.push(value)
    }
    boundValues(name, child, into)
  }
  return into
}

function findFirstJsxDescendant(node: SyntaxNode): SyntaxNode | null {
  if (JSX_NODE_TYPES.has(node.type)) return node
  for (const child of node.children) {
    if (child === null) continue
    const found = findFirstJsxDescendant(child)
    if (found !== null) return found
  }
  return null
}

function collectReturnedValues(node: SyntaxNode, into: SyntaxNode[]): void {
  if (node.type === "return_statement") {
    for (const child of node.namedChildren) if (child !== null) into.push(child)
    return
  }
  if (FUNCTION_SCOPE_TYPES.has(node.type)) return
  for (const child of node.namedChildren) if (child !== null) collectReturnedValues(child, into)
}

function collectReturnedElements(expression: SyntaxNode, into: SyntaxNode[]): void {
  const value = unwrapValue(expression)
  if (JSX_ELEMENT_TYPES.has(value.type)) into.push(value)
  for (const branch of branchesOf(value)) if (branch !== null) collectReturnedElements(branch, into)
}

function branchesOf(value: SyntaxNode): (SyntaxNode | null)[] {
  switch (value.type) {
    case "ternary_expression":
      return [value.childForFieldName("consequence"), value.childForFieldName("alternative")]
    case "binary_expression": {
      const operator = value.childForFieldName("operator")?.type ?? ""
      const left = value.childForFieldName("left")
      // An element is never falsy or nullish: `a && b` can only yield an element as `b`, and
      // `<A /> || b` and `<A /> ?? b` always yield `<A />`.
      if (operator === "&&") return [value.childForFieldName("right")]
      if (!FALLBACK_OPERATORS.has(operator)) return []
      if (left !== null && JSX_ELEMENT_TYPES.has(unwrapValue(left).type)) return [left]
      return [left, value.childForFieldName("right")]
    }
    default:
      return []
  }
}

function jsxElementName(node: SyntaxNode): string | null {
  if (node.type === "jsx_fragment") return null
  if (node.type === "jsx_self_closing_element") {
    const name = node.childForFieldName("name")
    return name === null ? null : name.text
  }
  const opening =
    node.childForFieldName("open_tag") ?? findNamedChildOfType(node, "jsx_opening_element")
  if (opening === null) return null
  const name = opening.childForFieldName("name")
  return name === null ? null : name.text
}
