import { childrenBelow, parentOf, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { ITEM_TYPES, identifierName, isSelfParameter, nameIn, WILDCARD } from "./ast"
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
  /** The `let` whose pattern takes the name out of its value. */
  readonly takenBy?: Node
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
    const binding = scope.bindings
      .get(name)
      ?.findLast((declared) => declared.visibleFrom <= node.startIndex)
    if (binding !== undefined) return { where: "local", binding, scope }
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
  "let_chain",
  "match_arm",
])

function buildScopes(root: Node): Scopes {
  const modules = moduleScopesOf(root)
  const placeByNode = new Map<number, Place>()
  const outermost: Place = { scope: null, module: modules.get(root.id) ?? EMPTY_MODULE }
  const unread = new Unread<Reached>([{ node: root, around: null, place: outermost }])
  for (const { node, around, place: placeAround } of unread) {
    let declaring = around
    let place = placeAround
    if (SCOPE_TYPES.has(node.type)) {
      declaring = { node, parent: around, bindings: new Map() }
      declareScope(node, declaring)
      place = { ...place, scope: declaring }
    } else if (HOLDS_ITEMS.has(node.type)) {
      place = { scope: null, module: modules.get(node.id) ?? place.module }
    }
    placeByNode.set(node.id, place)
    if (declaring !== null && node.type === "let_declaration") declareLet(node, declaring)
    unread.add(
      childrenBelow(node).map((child) => ({
        node: child,
        // An item written in a function reads none of the function's names.
        around: OPENS_ITEMS.has(child.type) ? null : declaring,
        place,
      })),
    )
  }
  const placeOf = (node: Node): Place => {
    for (let at: Node | null = node; at !== null; at = parentOf(at)) {
      const place = placeByNode.get(at.id)
      if (place !== undefined) return place
    }
    return outermost
  }
  return {
    scopeOf: (node) => placeOf(node).scope,
    moduleOf: (node) => placeOf(node).module,
  }
}

/** The scope and the module a node reads names in. */
interface Place {
  readonly scope: Scope | null
  readonly module: ModuleScope
}

interface Reached {
  readonly node: Node
  /** The scope a scope opened here is written in. */
  readonly around: Scope | null
  readonly place: Place
}

const HOLDS_ITEMS: ReadonlySet<string> = new Set(["mod_item", "impl_item", "trait_item"])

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
    // What follows a `let` of the chain reads the names it binds.
    case "let_chain":
      declareLetConditions(node, scope, (declaration) => declaration.endIndex)
      return
  }
}

function declareParameters(definition: Node, scope: Scope): void {
  const list = definition.childForFieldName("parameters")
  const from = definition.startIndex
  for (const parameter of list === null ? [] : writtenChildren(list)) {
    if (isSelfParameter(parameter)) {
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
  const owner = parentOf(block)
  if (owner === null) return
  const condition = owner.childForFieldName("condition")
  const runs =
    (owner.type === "if_expression" && owner.childForFieldName("consequence")?.id === block.id) ||
    (owner.type === "while_expression" && owner.childForFieldName("body")?.id === block.id)
  if (runs && condition !== null) {
    declareLetConditions(condition, scope, () => block.startIndex)
  }
  if (owner.type === "for_expression" && owner.childForFieldName("body")?.id === block.id) {
    for (const name of patternNames(owner.childForFieldName("pattern"))) {
      add(scope, untyped(identifierName(name), "pattern", block.startIndex))
    }
  }
}

// `if let Some(x) = a && let Ok(y) = b` binds every pattern of its chain.
function declareLetConditions(
  condition: Node,
  scope: Scope,
  visibleFrom: (declaration: Node) => number,
): void {
  const unread = new Unread([condition])
  for (const at of unread) {
    if (at.type === "let_chain") unread.add(writtenChildren(at))
    if (at.type !== "let_condition") continue
    for (const name of patternNames(at.childForFieldName("pattern")))
      add(scope, untyped(identifierName(name), "pattern", visibleFrom(at)))
  }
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
  for (const name of patternNames(pattern)) {
    const takenBy = isMutable(name) ? {} : { takenBy: declaration }
    add(scope, { ...untyped(identifierName(name), "let", visibleFrom), ...takenBy })
  }
}

function isMutable(bound: Node): boolean {
  const holder = parentOf(bound)
  return (
    holder?.type === "mut_pattern" ||
    holder?.children.some((child) => child?.type === "mutable_specifier") === true
  )
}

/**
 * The names a pattern binds, in the order written. A name that starts upper-case is a constant or
 * a unit variant the pattern compares against, as `None` is, by the naming every crate follows.
 */
export function patternNames(pattern: Node | null): Node[] {
  const names: Node[] = []
  const unread = new Unread(pattern === null ? [] : [pattern])
  for (const at of unread) {
    if (bindsName(at)) names.push(at)
    else unread.add(patternsIn(at))
  }
  return names
}

function bindsName(pattern: Node): boolean {
  if (pattern.type === "shorthand_field_identifier") return true
  return pattern.type === "identifier" && !/^\p{Lu}/u.test(identifierName(pattern))
}

// The patterns a pattern holds that bind names of their own.
function patternsIn(pattern: Node): Node[] {
  switch (pattern.type) {
    case "tuple_struct_pattern":
    case "struct_pattern": {
      const type = pattern.childForFieldName("type")
      return writtenChildren(pattern).filter((child) => child.id !== type?.id)
    }
    case "field_pattern": {
      const inner = pattern.childForFieldName("pattern")
      if (inner !== null) return [inner]
      return writtenChildren(pattern).filter((child) => child.type === "shorthand_field_identifier")
    }
    case "captured_pattern":
      return writtenChildren(pattern).slice(0, 2)
    case "match_pattern": {
      const condition = pattern.childForFieldName("condition")
      return writtenChildren(pattern).filter((child) => child.id !== condition?.id)
    }
    case "or_pattern":
      return writtenChildren(pattern).slice(0, 1)
    case "tuple_pattern":
    case "slice_pattern":
    case "ref_pattern":
    case "mut_pattern":
    case "reference_pattern":
      return writtenChildren(pattern)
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
  const unread = new Unread<{ holder: Node; list: Node; path: readonly string[] }>([
    { holder: root, list: root, path: [] },
  ])
  for (const { holder, list, path } of unread) {
    const items = new Map<string, Node[]>()
    for (const item of writtenChildren(list)) {
      if (!ITEM_TYPES.has(item.type)) continue
      const name = nameIn(item)
      if (name === undefined) continue
      const declared = items.get(name)
      if (declared === undefined) items.set(name, [item])
      else declared.push(item)
      const body = item.type === "mod_item" ? item.childForFieldName("body") : null
      if (body !== null) unread.add([{ holder: item, list: body, path: [...path, name] }])
    }
    const imports = new Map<string, UseBinding>()
    for (const binding of bindings) {
      if (binding.local === null || imports.has(binding.local)) continue
      if (sameModules(binding.modules, path)) imports.set(binding.local, binding)
    }
    modules.set(holder.id, { path, items, imports })
  }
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
