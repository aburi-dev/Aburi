import {
  childrenBelow,
  parentOf,
  throughParentheses,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { BLANK, declaredNames, expressionsOf, fieldChildren, leftNames, specsOf } from "./ast"
import { type ImportSpec, importSpecsOf } from "./imports"
import { typeParameterNamesOf } from "./type-parameters"
import { namedTypeOf } from "./types"

export type BindingKind =
  | "receiver"
  | "parameter"
  | "result"
  | "var"
  | "short"
  | "const"
  | "range"
  | "type"
  | "case"
  | "receive"

/** A name a function's code declares. */
export interface Binding {
  readonly name: string
  readonly kind: BindingKind
  /** Where the name starts to be visible: Go reads `x := x + 1`'s right side in the scope around. */
  readonly visibleFrom: number
  /** The type the declaration writes for the name. */
  readonly type: Node | null
  /** The one expression the declaration assigns the name. */
  readonly value: Node | null
  /** Where the declaration assigns the names the results of one call: the call, and this name's result. */
  readonly resultOf: { readonly call: Node; readonly index: number } | null
  /** A variadic parameter, whose type is a slice of the type it writes. */
  readonly variadic: boolean
}

export interface Scope {
  readonly node: Node
  /** The nearest scope around that declares a name. */
  readonly parent: Scope | null
  readonly bindings: Map<string, Binding[]>
  /** The type parameters the declarations around the scope declare. */
  readonly typeParameters: ReadonlySet<string>
}

/** What the file declares at its top level, and the packages it imports, by the names they bind. */
export interface FileScope {
  readonly declared: ReadonlyMap<string, readonly Node[]>
  /** The file's methods, each as its receiver's type and its name: `Repo.Save`. */
  readonly methods: ReadonlySet<string>
  readonly imports: ReadonlyMap<string, ImportSpec>
}

export interface Scopes {
  readonly file: FileScope
  scopeOf(node: Node): Scope | null
}

export type NameLookup =
  | { readonly where: "local"; readonly binding: Binding; readonly scope: Scope }
  | { readonly where: "file"; readonly declarations: readonly Node[] }
  | { readonly where: "import"; readonly spec: ImportSpec }
  /** Nothing the file writes binds it: another file of the package may, or the universe block. */
  | { readonly where: "unbound" }

const SCOPES_BY_TREE = new WeakMap<Tree, Scopes>()

export function scopesOf(tree: Tree): Scopes {
  let scopes = SCOPES_BY_TREE.get(tree)
  if (scopes === undefined) {
    scopes = buildScopes(tree.rootNode)
    SCOPES_BY_TREE.set(tree, scopes)
  }
  return scopes
}

/** The binding nearest the node that declares `name` where the node reads it. */
export function lookupName(scopes: Scopes, node: Node, name: string): NameLookup {
  for (let scope = scopes.scopeOf(node); scope !== null; scope = scope.parent) {
    // A redeclaration by `:=` assigns the variable the first declaration typed.
    const binding = scope.bindings
      .get(name)
      ?.find((declared) => declared.visibleFrom <= node.startIndex)
    if (binding !== undefined) return { where: "local", binding, scope }
  }
  const declarations = scopes.file.declared.get(name)
  if (declarations !== undefined) return { where: "file", declarations }
  const spec = scopes.file.imports.get(name)
  if (spec !== undefined) return { where: "import", spec }
  return { where: "unbound" }
}

/** The type parameters the declarations around the node declare. */
export function typeParametersAround(scopes: Scopes, node: Node): ReadonlySet<string> {
  return scopes.scopeOf(node)?.typeParameters ?? NO_TYPE_PARAMETERS
}

const NO_TYPE_PARAMETERS: ReadonlySet<string> = new Set()

const SCOPE_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "method_declaration",
  "func_literal",
  "block",
  "if_statement",
  "for_statement",
  "expression_switch_statement",
  "type_switch_statement",
  "expression_case",
  "type_case",
  "default_case",
  "communication_case",
])

function buildScopes(root: Node): Scopes {
  const byNode = new Map<number, Scope | null>()
  const opened: OpenedScope[] = []
  const unread = new Unread<Reached>([{ node: root, scope: null }])
  for (const { node, scope } of unread) {
    let current = scope
    if (SCOPE_TYPES.has(node.type)) {
      const around = scope?.typeParameters ?? NO_TYPE_PARAMETERS
      const typeParameters = FUNCTION_TYPES.has(node.type)
        ? new Set([...around, ...declaredTypeParameters(node)])
        : around
      const opening: OpenedScope = { node, parent: scope, bindings: new Map(), typeParameters }
      opened.push(opening)
      current = opening
      if (FUNCTION_TYPES.has(node.type)) declareSignature(node, current)
      if (node.type === "type_case") declareCaseAlias(node, current)
    }
    byNode.set(node.id, current)
    if (current !== null) declareIn(node, current)
    unread.add(childrenBelow(node).map((child) => ({ node: child, scope: current })))
  }
  // Each `else if` nests two scopes in the ones before it, and a lookup would climb them all.
  for (const scope of opened) {
    if (scope.parent?.bindings.size === 0) scope.parent = scope.parent.parent
  }
  return {
    file: fileScopeOf(root),
    scopeOf(node: Node): Scope | null {
      for (let at: Node | null = node; at !== null; at = parentOf(at)) {
        const scope = byNode.get(at.id)
        if (scope !== undefined) return scope
      }
      return null
    },
  }
}

interface Reached {
  readonly node: Node
  readonly scope: Scope | null
}

interface OpenedScope extends Scope {
  parent: Scope | null
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "method_declaration",
  "func_literal",
])

function add(scope: Scope, binding: Binding): void {
  if (binding.name === BLANK) return
  const bindings = scope.bindings.get(binding.name)
  if (bindings === undefined) scope.bindings.set(binding.name, [binding])
  else bindings.push(binding)
}

function declaredTypeParameters(definition: Node): string[] {
  return [
    ...typeParameterNamesOf(definition),
    ...receiverTypeParameters(definition.childForFieldName("receiver")),
  ]
}

function declareSignature(definition: Node, scope: Scope): void {
  const receiver = definition.childForFieldName("receiver")
  const from = definition.startIndex
  declareParameters(receiver, "receiver", from, scope)
  declareParameters(definition.childForFieldName("parameters"), "parameter", from, scope)
  const result = definition.childForFieldName("result")
  if (result?.type === "parameter_list") declareParameters(result, "result", from, scope)
}

/** The names `(l *List[T, K])` binds as type parameters: the type arguments a receiver writes. */
export function receiverTypeParameters(receiver: Node | null): string[] {
  const [parameter] = receiver === null ? [] : writtenChildren(receiver)
  let type = parameter?.childForFieldName("type") ?? null
  while (type?.type === "pointer_type" || type?.type === "parenthesized_type") {
    type = writtenChildren(type).at(-1) ?? null
  }
  if (type?.type !== "generic_type") return []
  const args = type.childForFieldName("type_arguments")
  return args === null
    ? []
    : writtenChildren(args).flatMap((arg) => {
        const [only, ...more] = writtenChildren(arg)
        return only?.type === "type_identifier" && more.length === 0 ? [only.text] : []
      })
}

function declareParameters(
  list: Node | null,
  kind: BindingKind,
  visibleFrom: number,
  scope: Scope,
): void {
  if (list === null) return
  for (const parameter of writtenChildren(list)) {
    const type = parameter.childForFieldName("type")
    const variadic = parameter.type === "variadic_parameter_declaration"
    for (const name of declaredNames(parameter)) {
      add(scope, {
        name: name.text,
        kind,
        visibleFrom,
        type,
        value: null,
        resultOf: null,
        variadic,
      })
    }
  }
}

function untyped(name: string, kind: BindingKind, visibleFrom: number): Binding {
  return { name, kind, visibleFrom, type: null, value: null, resultOf: null, variadic: false }
}

// A clause of `switch v := x.(type)` that lists one type binds `v` to that type.
function declareCaseAlias(clause: Node, scope: Scope): void {
  const statement = clause.parent
  if (statement?.type !== "type_switch_statement") return
  const [alias] = leftNames(statement.childForFieldName("alias"))
  const types = fieldChildren(clause, "type")
  const [only, ...more] = types
  if (alias === null || alias === undefined || only === undefined) return
  add(scope, {
    name: alias.text,
    kind: "case",
    visibleFrom: clause.startIndex,
    type: more.length === 0 && only.type !== "nil" ? only : null,
    value: null,
    resultOf: null,
    variadic: false,
  })
}

function declareIn(node: Node, scope: Scope): void {
  switch (node.type) {
    case "short_var_declaration":
    case "range_clause":
    case "receive_statement":
      declareAssigned(node, scope)
      return
    case "type_switch_statement": {
      const alias = node.childForFieldName("alias")
      for (const name of leftNames(alias)) {
        if (name === null || alias === null) continue
        add(scope, untyped(name.text, "case", alias.endIndex))
      }
      return
    }
    case "var_declaration":
    case "const_declaration":
      for (const spec of specsOf(
        node,
        node.type === "var_declaration" ? "var_spec" : "const_spec",
      )) {
        declareSpec(spec, node.type === "var_declaration" ? "var" : "const", scope)
      }
      return
    case "type_declaration":
      for (const spec of writtenChildren(node)) {
        const name = spec.childForFieldName("name")
        if (name === null) continue
        add(scope, {
          name: name.text,
          kind: "type",
          visibleFrom: name.startIndex,
          type: spec,
          value: null,
          resultOf: null,
          variadic: false,
        })
      }
      return
  }
}

// `:=` declares what it assigns; `=` in a `for … range` or a `select` case assigns names declared
// before.
function declareAssigned(node: Node, scope: Scope): void {
  if (!writtenTokens(node).includes(":=")) return
  const left = leftNames(node.childForFieldName("left"))
  const right = node.type === "range_clause" ? [] : expressionsOf(node.childForFieldName("right"))
  const [only] = right
  const call = right.length === 1 && left.length > 1 && only !== undefined ? callIn(only) : null
  const kind: BindingKind =
    node.type === "range_clause" ? "range" : node.type === "receive_statement" ? "receive" : "short"
  left.forEach((name, index) => {
    if (name === null) return
    add(scope, {
      name: name.text,
      kind,
      visibleFrom: node.endIndex,
      type: null,
      value: right.length === left.length ? (right[index] ?? null) : null,
      resultOf: call === null ? null : { call, index },
      variadic: false,
    })
  })
}

function declareSpec(spec: Node, kind: BindingKind, scope: Scope): void {
  const names = declaredNames(spec)
  const values = expressionsOf(spec.childForFieldName("value"))
  const [only] = values
  const call = values.length === 1 && names.length > 1 && only !== undefined ? callIn(only) : null
  const type = spec.childForFieldName("type")
  names.forEach((name, index) => {
    add(scope, {
      name: name.text,
      kind,
      visibleFrom: spec.endIndex,
      type,
      value: values.length === names.length ? (values[index] ?? null) : null,
      resultOf: call === null ? null : { call, index },
      variadic: false,
    })
  })
}

function callIn(expression: Node): Node | null {
  const written = throughParentheses(expression)
  return written.type === "call_expression" ? written : null
}

function writtenTokens(node: Node): string[] {
  return node.children.flatMap((child) => (child === null || child.isNamed ? [] : [child.type]))
}

function fileScopeOf(root: Node): FileScope {
  const declared = new Map<string, Node[]>()
  const methods = new Set<string>()
  const declare = (name: string, node: Node): void => {
    if (name === BLANK) return
    const nodes = declared.get(name)
    if (nodes === undefined) declared.set(name, [node])
    else nodes.push(node)
  }
  for (const declaration of writtenChildren(root)) {
    switch (declaration.type) {
      case "function_declaration": {
        const name = declaration.childForFieldName("name")
        if (name !== null) declare(name.text, declaration)
        break
      }
      case "method_declaration": {
        const [receiver] = writtenChildren(declaration.childForFieldName("receiver") ?? declaration)
        const owner = namedTypeOf(receiver?.childForFieldName("type") ?? null)
        const name = declaration.childForFieldName("name")
        if (owner !== null && name !== null) methods.add(`${owner}.${name.text}`)
        break
      }
      case "type_declaration":
        for (const spec of writtenChildren(declaration)) {
          const name = spec.childForFieldName("name")
          if (name === null) continue
          declare(name.text, spec)
        }
        break
      case "var_declaration":
      case "const_declaration":
        for (const spec of specsOf(
          declaration,
          declaration.type === "var_declaration" ? "var_spec" : "const_spec",
        )) {
          for (const name of declaredNames(spec)) declare(name.text, spec)
        }
        break
    }
  }
  const imports = new Map<string, ImportSpec>()
  for (const spec of importSpecsOf(root)) {
    if (spec.binding !== null && !imports.has(spec.binding)) imports.set(spec.binding, spec)
  }
  return { declared, methods, imports }
}
