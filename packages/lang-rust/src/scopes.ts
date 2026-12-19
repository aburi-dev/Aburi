import { isComment, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { ITEM_TYPES, identifierName, nameIn, WILDCARD } from "./ast"
import { inlineModulesAround, type UseBinding, useBindingsOf } from "./imports"

export type BindingKind = "self" | "parameter" | "let" | "pattern" | "item"

/** A name a function's code declares. */
export interface Binding {
  readonly name: string
  readonly kind: BindingKind
  /** Where the name starts to be visible: Rust reads `let x = x + 1`'s right side in the scope around. */
  readonly visibleFrom: number
  /** The type the declaration writes for the name. */
  readonly type: Node | null
  /** The one expression the declaration assigns the name. */
  readonly value: Node | null
}

export interface Scope {
  readonly node: Node
  readonly parent: Scope | null
  readonly bindings: Map<string, Binding[]>
}

/** What a module declares and what its `use` declarations bind, by name. */
export interface ModuleScope {
  /** The inline modules the module is, outermost first; none for the file's own. */
  readonly path: readonly string[]
  readonly items: ReadonlyMap<string, readonly Node[]>
  readonly imports: ReadonlyMap<string, UseBinding>
}

export interface Scopes {
  scopeOf(node: Node): Scope | null
  moduleOf(node: Node): ModuleScope
}

export type NameLookup =
  | { readonly where: "local"; readonly binding: Binding; readonly scope: Scope }
  | { readonly where: "item"; readonly declarations: readonly Node[]; readonly module: ModuleScope }
  | { readonly where: "import"; readonly binding: UseBinding }
  /** Nothing the file writes binds it: the prelude may, or a glob `use`. */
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

/** The binding nearest the node that declares `name` where the node reads it; a later `let` shadows an earlier. */
export function lookupName(scopes: Scopes, node: Node, name: string): NameLookup {
  for (let scope = scopes.scopeOf(node); scope !== null; scope = scope.parent) {
    const visible = (scope.bindings.get(name) ?? []).filter(
      (binding) => binding.visibleFrom <= node.startIndex,
    )
    const last = visible.at(-1)
    if (last !== undefined) return { where: "local", binding: last, scope }
  }
  const module = scopes.moduleOf(node)
  const declarations = module.items.get(name)
  if (declarations !== undefined) return { where: "item", declarations, module }
  const binding = module.imports.get(name)
  if (binding !== undefined) return { where: "import", binding }
  return { where: "unbound" }
}

const SCOPE_TYPES: ReadonlySet<string> = new Set([
  "function_item",
  "closure_expression",
  "block",
  "match_arm",
])

function buildScopes(root: Node): Scopes {
  const byNode = new Map<number, Scope>()
  const visit = (node: Node, scope: Scope | null): void => {
    let current = scope
    if (SCOPE_TYPES.has(node.type)) {
      current = { node, parent: scope, bindings: new Map() }
      byNode.set(node.id, current)
      declareScope(node, current)
    }
    if (current !== null && node.type === "let_declaration") declareLet(node, current)
    for (const child of writtenChildren(node)) {
      // An item written in a function reads none of the function's names.
      visit(child, OPENS_ITEMS.has(child.type) ? null : current)
    }
  }
  visit(root, null)
  const modules = moduleScopesOf(root)
  return {
    scopeOf(node: Node): Scope | null {
      for (let at: Node | null = node; at !== null; at = at.parent) {
        const scope = byNode.get(at.id)
        if (scope !== undefined) return scope
        if (at.type === "mod_item" || at.type === "impl_item" || at.type === "trait_item") {
          return null
        }
      }
      return null
    },
    moduleOf(node: Node): ModuleScope {
      for (let at: Node | null = node; at !== null; at = at.parent) {
        const module = modules.get(at.id)
        if (module !== undefined) return module
      }
      return modules.get(root.id) ?? EMPTY_MODULE
    },
  }
}

const EMPTY_MODULE: ModuleScope = { path: [], items: new Map(), imports: new Map() }

function add(scope: Scope, binding: Binding): void {
  if (binding.name === WILDCARD) return
  const bindings = scope.bindings.get(binding.name)
  if (bindings === undefined) scope.bindings.set(binding.name, [binding])
  else bindings.push(binding)
}

function declareScope(node: Node, scope: Scope): void {
  switch (node.type) {
    case "function_item":
    case "closure_expression":
      declareParameters(node, scope)
      return
    case "match_arm": {
      const pattern = node.childForFieldName("pattern")
      for (const name of patternNames(pattern))
        add(scope, untyped(identifierName(name), "pattern", node.startIndex))
      return
    }
    case "block":
      declareBlock(node, scope)
      return
  }
}

function declareParameters(definition: Node, scope: Scope): void {
  const list = definition.childForFieldName("parameters")
  const from = definition.startIndex
  for (const parameter of list === null ? [] : writtenChildren(list)) {
    if (parameter.type === "self_parameter") {
      add(scope, untyped("self", "self", from))
      continue
    }
    const pattern =
      parameter.type === "parameter" ? parameter.childForFieldName("pattern") : parameter
    const type = parameter.type === "parameter" ? parameter.childForFieldName("type") : null
    if (pattern?.type === "identifier") {
      add(scope, {
        name: identifierName(pattern),
        kind: "parameter",
        visibleFrom: from,
        type,
        value: null,
      })
      continue
    }
    for (const name of patternNames(pattern))
      add(scope, untyped(identifierName(name), "parameter", from))
  }
}

function untyped(name: string, kind: BindingKind, visibleFrom: number): Binding {
  return { name, kind, visibleFrom, type: null, value: null }
}

// A block declares its items for all of it, and the names an `if let`, a `while let` or a `for`
// binds for the block it runs.
function declareBlock(block: Node, scope: Scope): void {
  for (const child of writtenChildren(block)) {
    if (!ITEM_TYPES.has(child.type)) continue
    const name = nameIn(child)
    if (name !== undefined) add(scope, untyped(name, "item", block.startIndex))
  }
  const owner = block.parent
  if (owner === null) return
  const condition = owner.childForFieldName("condition")
  const runs =
    (owner.type === "if_expression" && owner.childForFieldName("consequence")?.id === block.id) ||
    (owner.type === "while_expression" && owner.childForFieldName("body")?.id === block.id)
  if (runs && condition !== null) {
    for (const name of letConditionNames(condition))
      add(scope, untyped(identifierName(name), "pattern", block.startIndex))
  }
  if (owner.type === "for_expression" && owner.childForFieldName("body")?.id === block.id) {
    for (const name of patternNames(owner.childForFieldName("pattern"))) {
      add(scope, untyped(identifierName(name), "pattern", block.startIndex))
    }
  }
}

// `if let Some(x) = a && let Ok(y) = b` binds every pattern of its chain.
function letConditionNames(condition: Node): Node[] {
  if (condition.type === "let_condition")
    return patternNames(condition.childForFieldName("pattern"))
  if (condition.type === "let_chain") return writtenChildren(condition).flatMap(letConditionNames)
  return []
}

function declareLet(declaration: Node, scope: Scope): void {
  const pattern = declaration.childForFieldName("pattern")
  const visibleFrom = declaration.endIndex
  if (pattern?.type === "identifier") {
    add(scope, {
      name: identifierName(pattern),
      kind: "let",
      visibleFrom,
      type: declaration.childForFieldName("type"),
      value: declaration.childForFieldName("value"),
    })
    return
  }
  for (const name of patternNames(pattern))
    add(scope, untyped(identifierName(name), "let", visibleFrom))
}

/**
 * The names a pattern binds, in the order written. A name that starts upper-case is a constant or
 * a unit variant the pattern compares against, as `None` is, by the naming every crate follows.
 */
export function patternNames(pattern: Node | null): Node[] {
  if (pattern === null || isComment(pattern)) return []
  switch (pattern.type) {
    case "identifier":
      return /^\p{Lu}/u.test(identifierName(pattern)) ? [] : [pattern]
    case "shorthand_field_identifier":
      return [pattern]
    case "tuple_struct_pattern":
    case "struct_pattern":
      return writtenChildren(pattern)
        .filter((child) => child.id !== pattern.childForFieldName("type")?.id)
        .flatMap(patternNames)
    case "field_pattern": {
      const inner = pattern.childForFieldName("pattern")
      if (inner !== null) return patternNames(inner)
      return writtenChildren(pattern).filter((child) => child.type === "shorthand_field_identifier")
    }
    case "captured_pattern": {
      const [name, inner] = writtenChildren(pattern)
      return [...(name === undefined ? [] : patternNames(name)), ...patternNames(inner ?? null)]
    }
    case "match_pattern": {
      const condition = pattern.childForFieldName("condition")
      return writtenChildren(pattern)
        .filter((child) => child.id !== condition?.id)
        .flatMap(patternNames)
    }
    case "or_pattern": {
      const [first] = writtenChildren(pattern)
      return first === undefined ? [] : patternNames(first)
    }
    case "tuple_pattern":
    case "slice_pattern":
    case "ref_pattern":
    case "mut_pattern":
    case "reference_pattern":
      return writtenChildren(pattern).flatMap(patternNames)
    default:
      return []
  }
}

const OPENS_ITEMS: ReadonlySet<string> = new Set([
  "function_item",
  "impl_item",
  "trait_item",
  "mod_item",
  "struct_item",
  "enum_item",
  "union_item",
  "const_item",
  "static_item",
])

// Each module of the file, its own and each inline one, by the node that declares it.
function moduleScopesOf(root: Node): Map<number, ModuleScope> {
  const modules = new Map<number, ModuleScope>()
  const bindings = useBindingsOf(root)
  const read = (holder: Node, list: Node, path: readonly string[]): void => {
    const items = new Map<string, Node[]>()
    for (const item of writtenChildren(list)) {
      if (!ITEM_TYPES.has(item.type)) continue
      const name = nameIn(item)
      if (name === undefined) continue
      const declared = items.get(name)
      if (declared === undefined) items.set(name, [item])
      else declared.push(item)
      const body = item.type === "mod_item" ? item.childForFieldName("body") : null
      if (body !== null) read(item, body, [...path, name])
    }
    const imports = new Map<string, UseBinding>()
    for (const binding of bindings) {
      if (binding.local === null || imports.has(binding.local)) continue
      if (sameModules(binding.modules, path)) imports.set(binding.local, binding)
    }
    modules.set(holder.id, { path, items, imports })
  }
  read(root, root, [])
  return modules
}

function sameModules(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index])
}

/** The qualified name of an item an inline module declares, as the Symbol it is names it. */
export function qualifiedIn(module: ModuleScope, name: string): string {
  return [...module.path, name].join(".")
}

export { inlineModulesAround }
