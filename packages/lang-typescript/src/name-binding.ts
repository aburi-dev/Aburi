import { DEFAULT_EXPORT_NAME, readStaticString } from "@aburi/core"
import { parentOf } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { findChild, firstNonCommentChild, nameFieldText, walkDescendants } from "./ast-helpers"
import { blocksSeenIn, exportsAmong, oncePerNamespace } from "./namespace-blocks"
import { collectPatternBindings } from "./pattern-bindings"
import { arrowAround } from "./typed-tag"

/** The scope nearest to a use that declares a value name, and the declarations it gives it. */
export interface NameBinding {
  readonly scope: Node
  readonly declarations: readonly Node[]
}

/** `null` when no scope around `use` declares the name: a global, or a name nothing declares. */
export function bindingOf(use: Node, name: string): NameBinding | null {
  for (let lookup = lookupsAbove(use); lookup !== null; lookup = lookup.next) {
    if (lookup.ownName !== null) {
      if (lookup.ownName === name) return { scope: lookup.scope, declarations: [lookup.scope] }
      continue
    }
    const declarations = lookup.bindings.get(name)
    if (declarations !== undefined) return { scope: lookup.scope, declarations }
  }
  return null
}

/** One place a name is looked up in: a scope's bindings, or a function expression's own name. */
interface Lookup {
  readonly scope: Node
  readonly bindings: ScopeBindings
  readonly ownName: string | null
  readonly next: Lookup | null
}

type LocalLookup = Omit<Lookup, "next">

/** The node the walk up reached a scope from, and whether that node is in a parameter's decorator. */
interface WalkStep {
  readonly child: Node
  readonly inParameterDecorator: boolean
}

type LookupMemo = readonly [Map<number, Lookup | null>, Map<number, Lookup | null>]

// Every use under a scope shares the chain above it, so `.parent`, which tree-sitter answers by
// descending from the root, and each node's type cross into Wasm once per node, not once per use.
const lookupCache = new WeakMap<Tree, LookupMemo>()

function lookupsAbove(use: Node): Lookup | null {
  const memo = lookupMemoOf(use.tree)
  const byStep = (step: WalkStep) => memo[step.inParameterDecorator ? 1 : 0]
  const climbed: { from: WalkStep; local: readonly LocalLookup[] }[] = []
  let step: WalkStep = { child: use, inParameterDecorator: false }
  let above = byStep(step).get(use.id)
  while (above === undefined) {
    const node = parentOf(step.child)
    if (node === null) {
      climbed.push({ from: step, local: [] })
      above = null
      break
    }
    const { local, inParameterDecorator } = lookupsAt(node, step)
    climbed.push({ from: step, local })
    step = { child: node, inParameterDecorator }
    above = byStep(step).get(node.id)
  }
  let chain: Lookup | null = above
  for (const { from, local } of climbed.reverse()) {
    chain = local.reduceRight<Lookup | null>((next, lookup) => ({ ...lookup, next }), chain)
    byStep(from).set(from.child.id, chain)
  }
  return chain
}

function lookupMemoOf(tree: Tree): LookupMemo {
  let memo = lookupCache.get(tree)
  if (memo === undefined) {
    memo = [new Map(), new Map()]
    lookupCache.set(tree, memo)
  }
  return memo
}

// What `node` adds to the chain when the walk reaches it from `step.child`, nearest first.
function lookupsAt(
  node: Node,
  step: WalkStep,
): { local: LocalLookup[]; inParameterDecorator: boolean } {
  const type = node.type
  const local: LocalLookup[] = []
  const inParameterDecorator =
    step.inParameterDecorator ||
    (type === "decorator" && PARAMETER_TYPES.has(parentOf(node)?.type ?? ""))
  const arrow = arrowAround(node, step.child)
  if (arrow !== null) addBindings(local, arrow)
  if (!seesScopeOf(node, type, step.child)) return { local, inParameterDecorator }
  // A parameter's decorator is evaluated around the function its parameter list belongs to.
  if (inParameterDecorator && FUNCTION_SCOPES.has(type)) {
    return { local, inParameterDecorator: false }
  }
  addBindings(local, node)
  if (NAMESPACE_SCOPES.has(type)) addNamespaceExports(local, node)
  const ownName = ownNameOf(node, type)
  if (ownName !== null) local.push({ scope: node, bindings: EMPTY_BINDINGS, ownName: ownName.text })
  return { local, inParameterDecorator }
}

function addBindings(local: LocalLookup[], scope: Node): void {
  const bindings = scopeBindings(scope)
  if (bindings.size > 0) local.push({ scope, bindings, ownName: null })
}

// A block of a namespace sees what the namespace's other blocks export, past what it declares.
function addNamespaceExports(local: LocalLookup[], namespace: Node): void {
  for (const blocks of blocksSeenIn(namespace)) {
    const [scope] = blocks
    const bindings = namespaceExports(blocks)
    if (scope !== undefined && bindings.size > 0) local.push({ scope, bindings, ownName: null })
  }
}

const namespaceExports = oncePerNamespace((blocks) =>
  collectBindings((bind) => {
    for (const statement of exportsAmong(blocks)) {
      const declaration = statement.childForFieldName("declaration")
      if (declaration?.type === "variable_declaration") bindDeclarators(declaration, bind)
      else bindStatement(statement, bind)
    }
  }),
)

/**
 * The name a function or class expression `export =` makes the module's value goes by: its own,
 * unless the scope around the statement binds that name, which the expression's name never shadows.
 */
export function assignedValueName(value: Node, statement: Node): string | null {
  const written = nameFieldText(value)
  return written !== null && bindingOf(statement, written) === null ? written : null
}

export function isModuleBinding(binding: NameBinding): boolean {
  return binding.scope.type === "program"
}

/**
 * Whether the binding is one of the module's declarations: what the module or a namespace in it
 * declares, or a class's or function expression's own name inside it where the declaration around
 * it binds the same name to it.
 */
export function isModuleDeclaration(binding: NameBinding, name: string): boolean {
  let at = binding
  while (!isModuleBinding(at) && !isNamespaceBody(at.scope)) {
    const declaration = declarationNaming(at, name)
    const outer = declaration === null ? null : bindingOf(declaration, name)
    if (outer?.declarations.some((d) => d.id === declaration?.id) !== true) return false
    at = outer
  }
  return true
}

// A namespace is declared only in a module or another namespace, so what it declares is the
// module's. Its `var` is bound by the namespace, the rest by its body.
function isNamespaceBody(scope: Node): boolean {
  if (NAMESPACE_SCOPES.has(scope.type)) return true
  return scope.type === "statement_block" && NAMESPACE_SCOPES.has(parentOf(scope)?.type ?? "")
}

const CLASS_DECLARATION_SCOPES: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
])

const NAMED_EXPRESSION_SCOPES: ReadonlySet<string> = new Set([
  "class",
  "function_expression",
  "generator_function",
])

// What binds a scope's own name around it: the class declaration itself, or the declarator a
// class or function expression is the value of under the same name.
function declarationNaming(binding: NameBinding, name: string): Node | null {
  const { scope, declarations } = binding
  if (declarations.length !== 1 || declarations[0]?.id !== scope.id) return null
  if (scope.childForFieldName("name")?.text !== name) return null
  if (CLASS_DECLARATION_SCOPES.has(scope.type)) return scope
  if (!NAMED_EXPRESSION_SCOPES.has(scope.type)) return null
  const declarator = parentOf(scope)
  return declarator?.type === "variable_declarator" &&
    declarator.childForFieldName("value")?.id === scope.id &&
    declarator.childForFieldName("name")?.text === name
    ? declarator
    : null
}

/** What an import binds a name to: the module it names and what that module exports it as. */
export interface ImportedValue {
  readonly module: string
  readonly exported: string
}

/**
 * The export `use` reads: the local name of a named or default import, or a member (`nav.redirect`)
 * of a module bound whole, by `import * as nav` or `import nav = require(…)`. `null` for any other
 * use, and unless the name's only binding is a module-scope import.
 */
export function importedValueOf(use: Node): ImportedValue | null {
  if (use.type === "identifier") {
    return importedThrough(use, (statement) => exportedAs(statement, use.text))
  }
  if (use.type !== "member_expression") return null
  const object = use.childForFieldName("object")
  const property = use.childForFieldName("property")
  if (object?.type !== "identifier" || property?.type !== "property_identifier") return null
  return importedThrough(object, (statement) =>
    namespaceNameOf(statement)?.text === object.text ? property.text : null,
  )
}

/** `importedValueOf` a name, which reads no one export of a module it is bound to whole. */
export function importBinding(
  name: Node,
): { readonly module: string; readonly exported: string | null } | null {
  const module = importedThrough(name, () => name.text)?.module
  if (module === undefined) return null
  return { module, exported: importedValueOf(name)?.exported ?? null }
}

function importedThrough(
  name: Node,
  exportedFrom: (statement: Node) => string | null,
): ImportedValue | null {
  const binding = bindingOf(name, name.text)
  const [statement, ...others] = binding?.declarations ?? []
  if (binding === null || !isModuleBinding(binding) || others.length > 0) return null
  if (statement?.type !== "import_statement") return null
  const specifier =
    statement.childForFieldName("source") ??
    findChild(findChild(statement, "import_require_clause") ?? statement, "string")
  const module = specifier === null ? null : readStaticString(specifier)
  const exported = exportedFrom(statement)
  return module === null || exported === null ? null : { module, exported }
}

function exportedAs(statement: Node, local: string): string | null {
  const clause = findChild(statement, "import_clause")
  for (const part of clause?.namedChildren ?? []) {
    if (part?.type === "identifier" && part.text === local) return DEFAULT_EXPORT_NAME
    if (part?.type !== "named_imports") continue
    for (const specifier of part.namedChildren) {
      if (specifier?.type !== "import_specifier") continue
      const name = specifier.childForFieldName("name")
      const alias = specifier.childForFieldName("alias")
      if (name === null || (alias ?? name).text !== local) continue
      return name.type === "string" ? readStaticString(name) : name.text
    }
  }
  return null
}

function namespaceNameOf(statement: Node): Node | null {
  const clause = findChild(statement, "import_clause")
  const namespace = clause === null ? null : findChild(clause, "namespace_import")
  if (namespace !== null) return findChild(namespace, "identifier")
  const required = findChild(statement, "import_require_clause")
  return required === null ? null : findChild(required, "identifier")
}

export const PARAMETER_TYPES: ReadonlySet<string> = new Set([
  "required_parameter",
  "optional_parameter",
])

// A function expression's own name is bound in a scope between its parameters and the code
// around it, so a parameter or a `var` of that name hides it.
function ownNameOf(scope: Node, type: string): Node | null {
  if (type !== "function_expression" && type !== "generator_function") return null
  return scope.childForFieldName("name")
}

export const FUNCTION_SCOPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "generator_function",
  "generator_function_declaration",
  "arrow_function",
  "method_definition",
])

const CLASS_SCOPES: ReadonlySet<string> = new Set([
  "class",
  "class_declaration",
  "abstract_class_declaration",
])

const NAMESPACE_SCOPES: ReadonlySet<string> = new Set(["internal_module", "module"])

// What a function's parameters bind, its own body and parameters see; its name and decorators are
// evaluated around it. A class's name is bound in its body.
function seesScopeOf(scope: Node, type: string, child: Node): boolean {
  if (FUNCTION_SCOPES.has(type)) {
    return ["body", "parameters", "parameter"].some(
      (field) => scope.childForFieldName(field)?.id === child.id,
    )
  }
  if (CLASS_SCOPES.has(type)) return scope.childForFieldName("body")?.id === child.id
  return true
}

type ScopeBindings = ReadonlyMap<string, readonly Node[]>

const EMPTY_BINDINGS: ScopeBindings = new Map()

const scopeCache = new WeakMap<Tree, Map<number, ScopeBindings>>()

function scopeBindings(scope: Node): ScopeBindings {
  let byScope = scopeCache.get(scope.tree)
  if (byScope === undefined) {
    byScope = new Map()
    scopeCache.set(scope.tree, byScope)
  }
  const cached = byScope.get(scope.id)
  if (cached !== undefined) return cached
  const found = collectBindings((bind) => bindScope(scope, bind))
  byScope.set(scope.id, found)
  return found
}

function collectBindings(collect: (bind: Bind) => void): ScopeBindings {
  const out = new Map<string, Node[]>()
  collect((name, declaration) => {
    const list = out.get(name.text)
    if (list === undefined) out.set(name.text, [declaration])
    else list.push(declaration)
  })
  return out.size === 0 ? EMPTY_BINDINGS : out
}

function bindScope(scope: Node, bind: Bind): void {
  switch (scope.type) {
    case "program":
      for (const statement of scope.namedChildren) if (statement) bindStatement(statement, bind)
      bindVars(scope, bind)
      break
    case "statement_block":
      for (const statement of scope.namedChildren) if (statement) bindStatement(statement, bind)
      break
    case "switch_body":
      for (const clause of scope.namedChildren) {
        for (const statement of clause?.childrenForFieldName("body") ?? []) {
          if (statement) bindStatement(statement, bind)
        }
      }
      break
    case "for_statement": {
      const initializer = scope.childForFieldName("initializer")
      if (initializer?.type === "lexical_declaration") bindDeclarators(initializer, bind)
      break
    }
    case "for_in_statement": {
      const left = scope.childForFieldName("left")
      const kind = scope.childForFieldName("kind")
      // A head with no keyword assigns what the code around the loop declares.
      if (left !== null && kind !== null && kind.type !== "var") bindPattern(left, scope, bind)
      break
    }
    case "catch_clause": {
      const parameter = scope.childForFieldName("parameter")
      if (parameter !== null) bindPattern(parameter, scope, bind)
      break
    }
    case "class_static_block":
      bindVars(scope, bind)
      break
    case "internal_module":
    case "module": {
      const body = scope.childForFieldName("body")
      if (body !== null) bindVars(body, bind)
      break
    }
    case "class":
    case "class_declaration":
    case "abstract_class_declaration": {
      const name = scope.childForFieldName("name")
      if (name !== null) bind(name, scope)
      break
    }
    default:
      if (FUNCTION_SCOPES.has(scope.type)) bindFunction(scope, bind)
  }
}

type Bind = (name: Node, declaration: Node) => void

function bindFunction(fn: Node, bind: Bind): void {
  const single = fn.childForFieldName("parameter")
  if (single !== null) bind(single, fn)
  for (const parameter of fn.childForFieldName("parameters")?.namedChildren ?? []) {
    if (parameter === null || !PARAMETER_TYPES.has(parameter.type)) continue
    const pattern = parameter.childForFieldName("pattern")
    if (pattern !== null && pattern.type !== "this") bindPattern(pattern, parameter, bind)
  }
  const body = fn.childForFieldName("body")
  if (body?.type === "statement_block") bindVars(body, bind)
}

function bindPattern(pattern: Node, declaration: Node, bind: Bind): void {
  for (const name of collectPatternBindings(pattern, "skip")) bind(name, declaration)
}

function bindDeclarators(declaration: Node, bind: Bind): void {
  for (const declarator of declaration.namedChildren) {
    if (declarator?.type !== "variable_declarator") continue
    const name = declarator.childForFieldName("name")
    if (name !== null) bindPattern(name, declarator, bind)
  }
}

const NAMED_DECLARATIONS: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
  "function_signature",
  "class_declaration",
  "abstract_class_declaration",
  "enum_declaration",
  "internal_module",
  "module",
])

// A `var` is bound by the function, namespace, static block or module around it (`bindVars`).
function bindStatement(statement: Node, bind: Bind): void {
  switch (statement.type) {
    case "lexical_declaration":
      bindDeclarators(statement, bind)
      return
    case "expression_statement": {
      // The grammar reads a namespace no `export` or `declare` leads as an expression.
      const written = firstNonCommentChild(statement)
      if (written !== null && NAMESPACE_SCOPES.has(written.type)) {
        bindStatement(written, bind)
        return
      }
      const declaration = usingDeclaration(statement)
      const name = declaration?.childForFieldName("left")
      if (declaration != null && name != null) bindPattern(name, declaration, bind)
      return
    }
    case "export_statement":
    case "ambient_declaration": {
      const declaration =
        statement.childForFieldName("declaration") ?? firstNonCommentChild(statement)
      if (declaration === null || declaration.type === "variable_declaration") return
      // `declare global { … }` declares its names in the scope every module sees.
      if (declaration.type === "statement_block") {
        for (const inner of declaration.namedChildren)
          if (inner !== null) bindStatement(inner, bind)
        return
      }
      bindStatement(declaration, bind)
      return
    }
    case "import_statement":
      for (const name of importedNames(statement)) bind(name, statement)
      return
    case "import_alias": {
      const name = firstNonCommentChild(statement)
      if (name !== null) bind(name, statement)
      return
    }
    default: {
      if (!NAMED_DECLARATIONS.has(statement.type)) return
      const name = statement.childForFieldName("name")
      if (name?.type === "identifier" || name?.type === "type_identifier") bind(name, statement)
    }
  }
}

// The grammar reads `using x = open()` and `await using x = open()` as an assignment.
function usingDeclaration(statement: Node): Node | null {
  let expression = firstNonCommentChild(statement)
  if (expression?.type === "await_expression") expression = firstNonCommentChild(expression)
  if (expression?.type !== "assignment_expression") return null
  return expression.children.some((child) => child?.type === "using") ? expression : null
}

function importedNames(statement: Node): Node[] {
  const out: Node[] = []
  for (const node of walkDescendants(statement)) {
    if (node.type === "import_specifier") {
      const local = node.childForFieldName("alias") ?? node.childForFieldName("name")
      if (local !== null) out.push(local)
    } else if (node.type === "identifier" && IMPORT_BINDERS.has(node.parent?.type ?? "")) {
      out.push(node)
    }
  }
  return out
}

const IMPORT_BINDERS: ReadonlySet<string> = new Set([
  "import_clause",
  "namespace_import",
  "import_require_clause",
])

// Every `var` the body declares, however deep in its blocks, but not in a nested function,
// namespace, or a class's methods and static blocks, which bind their own.
function bindVars(body: Node, bind: Bind): void {
  const stack = reversedNamedChildren(body)
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    const type = node.type
    if (bindsOwnVars(type) || HOLDS_NO_VAR.has(type)) continue
    if (type === "variable_declaration") {
      bindDeclarators(node, bind)
      continue
    }
    if (type === "for_in_statement" && node.childForFieldName("kind")?.type === "var") {
      const left = node.childForFieldName("left")
      if (left !== null) bindPattern(left, node, bind)
    }
    stack.push(...reversedNamedChildren(node))
  }
}

// Reversed, so a stack pops them in source order.
function reversedNamedChildren(node: Node): Node[] {
  return node.namedChildren.filter((child): child is Node => child !== null).reverse()
}

// These hold only expressions, types and names, where a `var` can stand only inside a function or
// class that binds it itself, so the walk for a body's `var`s need not read what is under them.
const HOLDS_NO_VAR: ReadonlySet<string> = new Set([
  "expression_statement",
  "lexical_declaration",
  "return_statement",
  "throw_statement",
  "parenthesized_expression",
  "import_statement",
  "type_alias_declaration",
  "interface_declaration",
  "comment",
])

function bindsOwnVars(type: string): boolean {
  return FUNCTION_SCOPES.has(type) || CLASS_SCOPES.has(type) || NAMESPACE_SCOPES.has(type)
}
