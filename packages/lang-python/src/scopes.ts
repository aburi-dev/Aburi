import { definitionOf, dottedName, qualifiedClassName } from "@aburi/python-support"
import { parentOf, throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { constructedClassOf, namedTypeOf } from "./annotations"
import { fromModuleSpecifier } from "./imports"

/** The module, and the name taken from it, an import binds; `*` where it binds the module itself. */
export interface ImportedName {
  /** As the import edge spells its `source`. */
  readonly module: string
  readonly name: string
}

/** One statement or parameter that binds a name in a scope. */
export interface Binding {
  readonly by: "parameter" | "import" | "definition" | "assignment" | "other"
  readonly imported?: ImportedName
  /** The named type the binding gives the name, as written: its annotation, or the class it constructs. */
  readonly type?: string
  /** The call whose result the binding holds, unless that call constructs a class. */
  readonly call?: Node
  readonly at: Node
}

export type ScopeKind = "module" | "class" | "function" | "comprehension"

export interface Scope {
  readonly node: Node
  readonly kind: ScopeKind
  readonly parent: Scope | null
  readonly bindings: ReadonlyMap<string, readonly Binding[]>
  readonly globals: ReadonlySet<string>
  readonly nonlocals: ReadonlySet<string>
  /** For a method: the class it is defined in, and the name its first parameter gives the receiver. */
  readonly method: MethodReceiver | null
}

export interface MethodReceiver {
  readonly owner: Node
  readonly receiver: string
  /** A `@classmethod`'s receiver, the class itself, which a call of it constructs. */
  readonly bindsClass: boolean
}

interface MutableScope extends Scope {
  readonly bindings: Map<string, Binding[]>
  readonly globals: Set<string>
  readonly nonlocals: Set<string>
}

/** Every scope of a tree, by the node whose code runs in it: a body, a lambda's body, a comprehension. */
export interface Scopes {
  readonly module: Scope
  /** The innermost scope `node` runs in. */
  scopeOf(node: Node): Scope
}

const COMPREHENSION_TYPES: ReadonlySet<string> = new Set([
  "list_comprehension",
  "set_comprehension",
  "dictionary_comprehension",
  "generator_expression",
])

const scopesByTree = new WeakMap<Tree, Scopes>()

export function scopesOf(tree: Tree): Scopes {
  let scopes = scopesByTree.get(tree)
  if (scopes === undefined) {
    scopes = buildScopes(tree.rootNode)
    scopesByTree.set(tree, scopes)
  }
  return scopes
}

function buildScopes(root: Node): Scopes {
  const regions = new Map<number, Scope>()
  const module = newScope(root, "module", null, null)
  regions.set(root.id, module)
  const builder = new ScopeBuilder(module, regions)
  builder.build(root)
  return {
    module,
    scopeOf(node: Node): Scope {
      for (let at: Node | null = node; at !== null; at = parentOf(at)) {
        const scope = regions.get(at.id)
        if (scope !== undefined) return scope
      }
      return module
    },
  }
}

function newScope(
  node: Node,
  kind: ScopeKind,
  parent: Scope | null,
  method: MethodReceiver | null,
): MutableScope {
  return {
    node,
    kind,
    parent,
    bindings: new Map(),
    globals: new Set(),
    nonlocals: new Set(),
    method,
  }
}

const UNPACKING_TARGETS: ReadonlySet<string> = new Set([
  "pattern_list",
  "tuple_pattern",
  "list_pattern",
  "list_splat_pattern",
  "expression_list",
  "tuple",
  "list",
])

interface Reached {
  readonly node: Node
  readonly scope: MutableScope
}

class ScopeBuilder {
  readonly #module: MutableScope
  readonly #regions: Map<number, Scope>
  /** What `#visit` leaves of the node to read, in the order it was entered. */
  #next: Reached[] = []

  constructor(module: MutableScope, regions: Map<number, Scope>) {
    this.#module = module
    this.#regions = regions
  }

  build(root: Node): void {
    const unread = new Unread<Reached>([{ node: root, scope: this.#module }])
    for (const { node, scope } of unread) {
      this.#next = []
      this.#visit(node, scope)
      unread.add(this.#next)
    }
  }

  #enter(node: Node, scope: MutableScope): void {
    this.#next.push({ node, scope })
  }

  #enterChildren(node: Node, scope: MutableScope): void {
    for (const child of writtenChildren(node)) this.#enter(child, scope)
  }

  #visit(node: Node, scope: MutableScope): void {
    if (!this.#regions.has(node.id)) this.#regions.set(node.id, scope)
    switch (node.type) {
      case "decorated_definition":
        for (const child of writtenChildren(node)) {
          if (child.type === "decorator") this.#enterChildren(child, scope)
        }
        this.#enter(definitionOf(node), scope)
        return
      case "function_definition":
        this.#function(node, scope)
        return
      case "class_definition":
        this.#class(node, scope)
        return
      case "lambda":
        this.#lambda(node, scope)
        return
      case "assignment":
        this.#assignment(node, scope)
        return
      case "augmented_assignment": {
        const left = node.childForFieldName("left")
        if (left !== null) this.#bindTarget(left, scope, { by: "other", at: node })
        const right = node.childForFieldName("right")
        if (right !== null) this.#enter(right, scope)
        return
      }
      case "for_statement":
      case "for_in_clause": {
        const left = node.childForFieldName("left")
        if (left !== null) this.#bindTarget(left, scope, { by: "other", at: node })
        for (const child of writtenChildren(node))
          if (child.id !== left?.id) this.#enter(child, scope)
        return
      }
      case "as_pattern": {
        const alias = node.childForFieldName("alias")
        for (const child of writtenChildren(node)) {
          if (child.id === alias?.id) this.#bindTarget(child, scope, { by: "other", at: node })
          else this.#enter(child, scope)
        }
        return
      }
      case "named_expression": {
        const name = node.childForFieldName("name")
        if (name !== null) this.#bind(name.text, walrusScope(scope), { by: "other", at: node })
        const value = node.childForFieldName("value")
        if (value !== null) this.#enter(value, scope)
        return
      }
      case "import_statement":
      case "import_from_statement":
        for (const [local, imported] of importedNames(node)) {
          this.#bind(local, scope, { by: "import", imported, at: node })
        }
        return
      case "global_statement":
        for (const name of writtenChildren(node)) scope.globals.add(name.text)
        return
      case "nonlocal_statement":
        for (const name of writtenChildren(node)) scope.nonlocals.add(name.text)
        return
      case "type_alias_statement": {
        const name = aliasName(node)
        if (name !== null) this.#bind(name, scope, { by: "definition", at: node })
        return
      }
      case "case_clause":
        for (const child of writtenChildren(node)) {
          if (child.type === "case_pattern") this.#bindCapturesIn(child, scope, node)
          else this.#enter(child, scope)
        }
        return
      default:
        if (COMPREHENSION_TYPES.has(node.type)) {
          const inner = newScope(node, "comprehension", scope, null)
          this.#regions.set(node.id, inner)
          this.#enterChildren(node, inner)
          return
        }
        this.#enterChildren(node, scope)
    }
  }

  #function(node: Node, scope: MutableScope): void {
    const name = node.childForFieldName("name")
    if (name !== null) this.#bind(name.text, scope, { by: "definition", at: node })
    const parameters = node.childForFieldName("parameters")
    const returnType = node.childForFieldName("return_type")
    if (returnType !== null) this.#enter(returnType, scope)
    const body = node.childForFieldName("body")
    if (body === null) {
      if (parameters !== null) this.#parameterDefaults(parameters, scope)
      return
    }
    const inner = newScope(node, "function", scope, methodReceiverOf(node, scope))
    this.#regions.set(body.id, inner)
    if (parameters !== null) {
      this.#parameterDefaults(parameters, scope)
      this.#bindParameters(parameters, inner)
    }
    this.#enterChildren(body, inner)
  }

  #lambda(node: Node, scope: MutableScope): void {
    const parameters = node.childForFieldName("parameters")
    const body = node.childForFieldName("body")
    if (parameters !== null) this.#parameterDefaults(parameters, scope)
    if (body === null) return
    const inner = newScope(node, "function", scope, null)
    this.#regions.set(body.id, inner)
    if (parameters !== null) this.#bindParameters(parameters, inner)
    this.#enter(body, inner)
  }

  #class(node: Node, scope: MutableScope): void {
    const name = node.childForFieldName("name")
    if (name !== null) this.#bind(name.text, scope, { by: "definition", at: node })
    const superclasses = node.childForFieldName("superclasses")
    if (superclasses !== null) this.#enter(superclasses, scope)
    const body = node.childForFieldName("body")
    if (body === null) return
    const inner = newScope(node, "class", scope, null)
    this.#regions.set(body.id, inner)
    this.#enterChildren(body, inner)
  }

  #assignment(node: Node, scope: MutableScope): void {
    const left = node.childForFieldName("left")
    const right = node.childForFieldName("right")
    const annotation = node.childForFieldName("type")
    const value = right === null ? null : assignedValue(right)
    const type = annotation === null ? null : namedTypeOf(annotation)
    const constructed = value === null ? null : constructedClassOf(value)
    const call = value !== null && constructed === null && value.type === "call" ? value : null
    if (left !== null) {
      this.#bindTarget(left, scope, {
        by: "assignment",
        at: node,
        ...(type !== null ? { type } : constructed !== null ? { type: constructed } : {}),
        ...(call !== null && type === null ? { call } : {}),
      })
    }
    if (annotation !== null) this.#enter(annotation, scope)
    if (right !== null) this.#enter(right, scope)
  }

  // Defaults and annotations run where the function is defined, not in its body.
  #parameterDefaults(parameters: Node, scope: MutableScope): void {
    for (const parameter of writtenChildren(parameters)) {
      for (const part of [
        parameter.childForFieldName("value"),
        parameter.childForFieldName("type"),
      ]) {
        if (part !== null) this.#enter(part, scope)
      }
    }
  }

  #bindParameters(parameters: Node, scope: MutableScope): void {
    for (const parameter of writtenChildren(parameters)) {
      const name = parameterName(parameter)
      if (name === null) continue
      const annotation = parameter.childForFieldName("type")
      const type = annotation === null ? null : namedTypeOf(annotation)
      this.#bind(name, scope, {
        by: "parameter",
        at: parameter,
        ...(type === null ? {} : { type }),
      })
    }
  }

  #bindTarget(target: Node, scope: MutableScope, binding: Binding): void {
    const unread = new Unread([{ target, binding }])
    for (const { target, binding } of unread) {
      const written = throughParentheses(target)
      if (written.type === "identifier") {
        this.#bind(written.text, scope, binding)
      } else if (written.type === "as_pattern_target") {
        unread.add(writtenChildren(written).map((child) => ({ target: child, binding })))
      } else if (UNPACKING_TARGETS.has(written.type)) {
        // Unpacked, each name takes a part of the value, which says nothing of its type.
        const part: Binding = { by: binding.by, at: binding.at }
        unread.add(writtenChildren(written).map((child) => ({ target: child, binding: part })))
      } else {
        // An attribute or a subscript assigns into a value, which the code reading it runs.
        this.#enter(written, scope)
      }
    }
  }

  #bindCapturesIn(pattern: Node, scope: MutableScope, clause: Node): void {
    for (const node of capturedNames(pattern)) {
      this.#bind(node.text, scope, { by: "other", at: clause })
    }
  }

  #bind(name: string, scope: MutableScope, binding: Binding): void {
    const target = this.#bindingScope(name, scope)
    const bound = target.bindings.get(name)
    if (bound === undefined) target.bindings.set(name, [binding])
    else bound.push(binding)
  }

  // `global` moves a name's bindings to the module, `nonlocal` to the function around that binds it.
  #bindingScope(name: string, scope: MutableScope): MutableScope {
    if (scope.globals.has(name)) return this.#module
    if (!scope.nonlocals.has(name)) return scope
    for (let outer = scope.parent; outer !== null; outer = outer.parent) {
      if (outer.kind === "module") break
      if (outer.kind !== "function") continue
      if (outer.nonlocals.has(name)) return this.#bindingScope(name, outer as MutableScope)
      if (outer.bindings.has(name)) return outer as MutableScope
    }
    return scope
  }
}

// `(x := v)` in a comprehension binds `x` in the function the comprehension is written in.
function walrusScope(scope: MutableScope): MutableScope {
  let current: Scope = scope
  while (current.kind === "comprehension" && current.parent !== null) current = current.parent
  return current as MutableScope
}

function methodReceiverOf(node: Node, scope: Scope): MethodReceiver | null {
  if (scope.kind !== "class") return null
  const decorators = decoratorNamesOf(node)
  if (decorators.includes("staticmethod")) return null
  const first = receiverParameter(node)
  const receiver = first === null ? null : parameterName(first)
  if (receiver === null) return null
  return { owner: scope.node, receiver, bindsClass: decorators.includes("classmethod") }
}

/**
 * A definition's first parameter, where a call through an instance or a class binds the receiver to
 * it: one written by name, not `*args` or `**kwargs`, which take the receiver among the rest.
 */
export function receiverParameter(definition: Node): Node | null {
  const parameters = definition.childForFieldName("parameters")
  const [first] = parameters === null ? [] : writtenChildren(parameters)
  if (first === undefined || splatOf(first) !== null) return null
  return parameterName(first) === null ? null : first
}

export type SplatPattern = "list_splat_pattern" | "dictionary_splat_pattern"

/** The pattern that makes a parameter `*args` or `**kwargs`, annotated or not; null for any other. */
export function splatOf(parameter: Node): SplatPattern | null {
  for (const { type } of [parameter, ...writtenChildren(parameter)]) {
    if (type === "list_splat_pattern" || type === "dictionary_splat_pattern") return type
  }
  return null
}

/** The names the decorators above a definition are written with, each its last segment. */
export function decoratorNamesOf(definition: Node): string[] {
  const statement = definition.parent?.type === "decorated_definition" ? definition.parent : null
  if (statement === null) return []
  return writtenChildren(statement)
    .filter((child) => child.type === "decorator")
    .flatMap((decorator) => {
      const [written] = writtenChildren(decorator)
      if (written === undefined) return []
      const inner = throughParentheses(written)
      const callee = inner.type === "call" ? inner.childForFieldName("function") : inner
      const name = callee === null ? null : dottedName(throughParentheses(callee))
      return name === null ? [] : [name.slice(name.lastIndexOf(".") + 1)]
    })
}

/** The name a parameter binds, its `*` or `**` aside; null for a bare `*` or `/`. */
export function parameterName(parameter: Node): string | null {
  switch (parameter.type) {
    case "identifier":
      return parameter.text
    case "typed_parameter":
    case "list_splat_pattern":
    case "dictionary_splat_pattern": {
      const name = writtenChildren(parameter).find((child) => child.type === "identifier")
      if (name !== undefined) return name.text
      const inner = writtenChildren(parameter)[0]
      return inner === undefined ? null : parameterName(inner)
    }
    case "default_parameter":
    case "typed_default_parameter":
      return parameter.childForFieldName("name")?.text ?? null
    default:
      return null
  }
}

/** `a = b = v` assigns `v` to both. */
export function assignedValue(right: Node): Node {
  let value = right
  while (value.type === "assignment") {
    const inner = value.childForFieldName("right")
    if (inner === null) break
    value = inner
  }
  return throughParentheses(value)
}

function aliasName(statement: Node): string | null {
  const left = statement.childForFieldName("left")
  const [written] = left === null ? [] : writtenChildren(left)
  if (written === undefined) return null
  if (written.type === "identifier") return written.text
  if (written.type === "generic_type") return writtenChildren(written)[0]?.text ?? null
  return null
}

// A name alone in a pattern captures; a dotted one reads a value.
function capturedNames(pattern: Node): Node[] {
  const out: Node[] = []
  const unread = new Unread<{ readonly node: Node; readonly parent: Node | null }>([
    { node: pattern, parent: null },
  ])
  for (const { node, parent } of unread) {
    if (node.type === "dotted_name") {
      const parts = writtenChildren(node)
      const [only] = parts
      const classOfPattern =
        parent?.type === "class_pattern" && parent.namedChild(0)?.id === node.id
      if (parts.length === 1 && only !== undefined && only.text !== "_" && !classOfPattern) {
        out.push(only)
      }
      continue
    }
    if (node.type === "identifier") {
      // The name after `as`, after `*` or `**`, and a keyword pattern's own name, which it does not bind.
      if (parent?.type === "keyword_pattern" && parent.namedChild(0)?.id === node.id) continue
      if (node.text !== "_") out.push(node)
      continue
    }
    unread.add(writtenChildren(node).map((child) => ({ node: child, parent: node })))
  }
  return out
}

/** Each local name an import statement binds, with the module and name it takes. */
export function importedNames(statement: Node): [string, ImportedName][] {
  if (statement.type === "import_statement") {
    return statement.childrenForFieldName("name").flatMap((name): [string, ImportedName][] => {
      if (name.type === "aliased_import") {
        const module = dottedName(name.childForFieldName("name") ?? name)
        const alias = name.childForFieldName("alias")?.text
        return module === null || alias === undefined ? [] : [[alias, { module, name: "*" }]]
      }
      const module = dottedName(name)
      const head = module?.split(".")[0]
      return head === undefined ? [] : [[head, { module: head, name: "*" }]]
    })
  }
  const module = fromModuleSpecifier(statement.childForFieldName("module_name"))
  if (module === null) return []
  return statement.childrenForFieldName("name").flatMap((name): [string, ImportedName][] => {
    const written = name.type === "aliased_import" ? name.childForFieldName("name") : name
    const imported = written === null ? null : dottedName(written)
    const local = name.type === "aliased_import" ? name.childForFieldName("alias")?.text : imported
    if (imported === null || local === undefined || local === null) return []
    return [[local, { module, name: imported }]]
  })
}

/** What a name means where `at` reads it: a scope nearer than the module, the module, or nothing. */
export type NameLookup =
  | { readonly where: "local"; readonly scope: Scope; readonly bindings: readonly Binding[] }
  | { readonly where: "module"; readonly bindings: readonly Binding[] }
  | { readonly where: "unbound" }

export function lookupName(scopes: Scopes, at: Node, name: string): NameLookup {
  return lookupFrom(scopes, scopes.scopeOf(at), name)
}

function lookupFrom(scopes: Scopes, from: Scope, name: string): NameLookup {
  let first = true
  for (let scope: Scope | null = from; scope !== null; scope = scope.parent) {
    if (scope.kind === "module") break
    // A class body's names are seen by the code written in the body itself, and by nothing it nests.
    if (scope.kind === "class" && !first) continue
    first = false
    if (scope.globals.has(name)) break
    // The function around that binds the name holds every binding of it.
    if (scope.nonlocals.has(name)) continue
    const bound = scope.bindings.get(name)
    if (bound !== undefined) return { where: "local", scope, bindings: bound }
  }
  const bound = scopes.module.bindings.get(name)
  return bound === undefined ? { where: "unbound" } : { where: "module", bindings: bound }
}

/**
 * The one type every binding gives a name, as the module reads it, or null where one gives none or
 * two disagree. Read once per name of a scope, whose bindings every call on the name would go over.
 */
export function agreedType(scopes: Scopes, found: NameLookup): string | null {
  if (found.where === "unbound") return null
  let type = agreedTypes.get(found.bindings)
  if (type === undefined) {
    const scope = found.where === "local" ? found.scope : scopes.module
    type = typeEveryBindingGives(scopes, scope, found.bindings)
    agreedTypes.set(found.bindings, type)
  }
  return type
}

const agreedTypes = new WeakMap<readonly Binding[], string | null>()

function typeEveryBindingGives(
  scopes: Scopes,
  scope: Scope,
  bindings: readonly Binding[],
): string | null {
  let agreed: string | null = null
  for (const binding of bindings) {
    const type = typeGivenBy(scopes, scope, binding)
    if (type === null || (agreed !== null && type !== agreed)) return null
    agreed = type
  }
  return agreed
}

/** The type a binding of `scope` gives its name, as the module reads it. */
export function typeGivenBy(scopes: Scopes, scope: Scope, binding: Binding): string | null {
  if (binding.type === undefined && binding.call !== undefined) {
    const owner = classConstructedThroughReceiver(scopes, binding.call)
    return owner === null ? null : qualifiedClassName(owner)
  }
  // A parameter's annotation runs where its function is defined.
  const written = binding.by === "parameter" ? (scope.parent ?? scope) : scope
  return readAsAtModule(scopes, written, binding.type ?? null)
}

/** The method whose receiver a name is: its first parameter, which nothing in the method rebinds. */
export function methodReceiving(found: NameLookup, name: string): MethodReceiver | null {
  if (found.where !== "local") return null
  const method = found.scope.method
  if (method === null || method.receiver !== name) return null
  const [first] = found.bindings
  return found.bindings.length === 1 && first?.by === "parameter" ? method : null
}

/** The class whose `@classmethod` writes `call` as a call of its receiver: `cls(…)`. */
export function classConstructedThroughReceiver(scopes: Scopes, call: Node): Node | null {
  const written = call.childForFieldName("function")
  const callee = written === null ? null : throughParentheses(written)
  if (callee?.type !== "identifier") return null
  const method = methodReceiving(lookupName(scopes, callee, callee.text), callee.text)
  return method?.bindsClass === true ? method.owner : null
}

/** The one call a name's only binding holds the result of. */
export function heldCallOf(bindings: readonly Binding[]): Node | null {
  const [first] = bindings
  return bindings.length === 1 ? (first?.call ?? null) : null
}

/** The import a name's bindings all come from, or null where anything else binds it. */
export function importOf(bindings: readonly Binding[]): ImportedName | null {
  const [first] = bindings
  const imported = first?.imported
  if (imported === undefined) return null
  const same = bindings.every(
    (binding) =>
      binding.imported?.module === imported.module && binding.imported.name === imported.name,
  )
  return same ? imported : null
}

/**
 * `name` as `at` reads it, where the module reads it alike: what a scope between them declares, or
 * imports over a declaration of the module, means something else there. Null where it does not.
 */
export function boundAsAtModule(scopes: Scopes, at: Node, name: string | null): string | null {
  return readAsAtModule(scopes, scopes.scopeOf(at), name)
}

function readAsAtModule(scopes: Scopes, from: Scope, name: string | null): string | null {
  if (name === null) return null
  const head = name.split(".")[0] ?? name
  const found = lookupFrom(scopes, from, head)
  if (found.where !== "local") return name
  if (importOf(found.bindings) === null) return null
  const atModule = scopes.module.bindings.get(head) ?? []
  return atModule.every((binding) => binding.by === "import") ? name : null
}
