import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { constructedClassOf, namedTypeOf } from "./annotations"
import { dottedName } from "./ast"
import {
  type Binding,
  boundAsAtModule,
  lookupName,
  type Scope,
  type Scopes,
  scopesOf,
  typeGivenBy,
} from "./scopes"

/** What a class declares, read once per class of a tree. */
export interface ClassInfo {
  /** The class as the module binds it, `Outer.Inner` for one a class nests; null inside a function. */
  readonly qualifiedName: string | null
  /** The names its bases are written with, type arguments aside, in order, the typing forms aside. */
  readonly bases: readonly string[]
  /** Every name it gives its instances: a method, a class attribute, one its methods assign. */
  readonly members: ReadonlySet<string>
  /** By member, the one named type every assignment of it gives, as the module reads it. */
  readonly memberTypes: ReadonlyMap<string, string>
  /** Its data members, each with its first declaration: in the class body, else in a method. */
  readonly fields: readonly { readonly name: string; readonly declaration: Node }[]
}

// What a class writes among its bases that makes it generic or a protocol, or names every class.
const NOT_A_BASE: ReadonlySet<string> = new Set(["object", "Generic", "Protocol"])

const classesByTree = new WeakMap<Tree, Map<number, ClassInfo>>()

export function classInfoOf(classNode: Node): ClassInfo {
  let classes = classesByTree.get(classNode.tree)
  if (classes === undefined) {
    classes = new Map()
    classesByTree.set(classNode.tree, classes)
  }
  let info = classes.get(classNode.id)
  if (info === undefined) {
    info = readClass(classNode)
    classes.set(classNode.id, info)
  }
  return info
}

function readClass(classNode: Node): ClassInfo {
  const scopes = scopesOf(classNode.tree)
  const body = classNode.childForFieldName("body")
  const classScope = body === null ? null : scopes.scopeOf(body)
  const members = new Set<string>()
  const annotatedOnly = new Set<string>()
  const typed = new Map<string, (string | null)[]>()
  const declarations = new Map<string, Node>()
  // An annotation without a value gives the name a type and no value, so the class does not hide
  // a member it inherits by it.
  const note = (name: string, type: string | null | undefined, declaration: Node | null) => {
    if (declaration !== null && isAnnotationAlone(declaration)) annotatedOnly.add(name)
    else members.add(name)
    if (type !== undefined) typed.set(name, [...(typed.get(name) ?? []), type])
    if (declaration !== null && !declarations.has(name)) declarations.set(name, declaration)
  }
  const methods: Node[] = []
  if (classScope !== null && classScope.node.id === classNode.id) {
    for (const [name, bindings] of classScope.bindings) {
      for (const binding of bindings) {
        if (binding.by === "definition" && binding.at.type === "function_definition") {
          methods.push(binding.at)
          members.add(name)
          continue
        }
        const field = binding.by === "assignment" && !holdsLambda(binding.at)
        note(
          name,
          field ? typeOfBinding(scopes, classScope, binding) : undefined,
          field ? statementOf(binding.at) : null,
        )
      }
    }
  }
  const selfAssigned = new Map<string, Node>()
  for (const method of methods.sort((a, b) => a.startIndex - b.startIndex)) {
    for (const { name, assignment, type } of receiverAssignments(method)) {
      const statement = statementOf(assignment)
      if (isAnnotationAlone(statement)) annotatedOnly.add(name)
      else members.add(name)
      if (type !== undefined) typed.set(name, [...(typed.get(name) ?? []), type])
      if (!selfAssigned.has(name)) selfAssigned.set(name, statement)
    }
  }
  const memberTypes = new Map<string, string>()
  for (const [name, types] of typed) {
    const agreed = agreedOf(types)
    if (agreed !== null) memberTypes.set(name, agreed)
  }
  const methodNames = new Set(
    methods.flatMap((method) => method.childForFieldName("name")?.text ?? []),
  )
  const fields = [...new Set([...members, ...annotatedOnly])]
    .filter((name) => !methodNames.has(name))
    .flatMap((name) => {
      const declaration = declarations.get(name) ?? selfAssigned.get(name)
      return declaration === undefined ? [] : [{ name, declaration }]
    })
    .sort((a, b) => a.declaration.startIndex - b.declaration.startIndex)
  return {
    qualifiedName: qualifiedClassName(classNode),
    bases: basesOf(classNode),
    members,
    memberTypes,
    fields,
  }
}

// `None` sets a member no value yet, so it neither gives the member a type nor takes one away.
function typeOfBinding(scopes: Scopes, scope: Scope, binding: Binding): string | null | undefined {
  if (binding.type !== undefined) return typeGivenBy(scopes, scope, binding)
  const right = binding.at.childForFieldName("right")
  if (right !== null && throughParentheses(right).type === "none") return undefined
  return null
}

function agreedOf(types: readonly (string | null)[]): string | null {
  const [first, ...rest] = types
  if (first === undefined || first === null) return null
  return rest.every((type) => type === first) ? first : null
}

function isAnnotationAlone(statement: Node): boolean {
  const [assignment] =
    statement.type === "expression_statement" ? writtenChildren(statement) : [statement]
  return assignment?.type === "assignment" && assignment.childForFieldName("right") === null
}

function holdsLambda(assignment: Node): boolean {
  const right = assignment.childForFieldName("right")
  return right !== null && throughParentheses(right).type === "lambda"
}

/** The statement an assignment is written as: the assignment's own line in a block. */
export function statementOf(assignment: Node): Node {
  return assignment.parent?.type === "expression_statement" ? assignment.parent : assignment
}

interface ReceiverAssignment {
  readonly name: string
  readonly assignment: Node
  /** Undefined where the value says nothing either way, as `None` does. */
  readonly type: string | null | undefined
}

// What a method assigns to a member of its receiver, `self.x = …`, and of nothing that rebinds it.
function receiverAssignments(method: Node): ReceiverAssignment[] {
  const scopes = scopesOf(method.tree)
  const body = method.childForFieldName("body")
  const scope = body === null ? null : scopes.scopeOf(body)
  const receiver = scope?.method?.receiver
  if (body === null || scope === null || receiver === undefined) return []
  const out: ReceiverAssignment[] = []
  for (const node of walkDescendants(body)) {
    if (node.type !== "assignment" && node.type !== "augmented_assignment") continue
    const left = node.childForFieldName("left")
    if (left === null) continue
    for (const target of assignedTargets(left)) {
      const object = target.childForFieldName("object")
      const attribute = target.childForFieldName("attribute")
      if (object?.type !== "identifier" || object.text !== receiver || attribute === null) continue
      const found = lookupName(scopes, object, receiver)
      if (found.where !== "local" || found.scope.node.id !== method.id) continue
      const single = target.id === throughParentheses(left).id
      out.push({
        name: attribute.text,
        assignment: node,
        type: single && node.type === "assignment" ? assignedType(node, scopes, scope) : null,
      })
    }
  }
  return out
}

function assignedTargets(left: Node): Node[] {
  const written = throughParentheses(left)
  if (written.type === "attribute") return [written]
  if (
    written.type === "pattern_list" ||
    written.type === "tuple_pattern" ||
    written.type === "list_pattern" ||
    written.type === "expression_list" ||
    written.type === "tuple" ||
    written.type === "list"
  ) {
    return writtenChildren(written).flatMap(assignedTargets)
  }
  return []
}

// An annotation that names no one type leaves it to the value, as a binding's type does.
function assignedType(assignment: Node, scopes: Scopes, scope: Scope): string | null | undefined {
  const annotation = assignment.childForFieldName("type")
  const annotated = annotation === null ? null : namedTypeOf(annotation)
  if (annotated !== null) return boundAsAtModule(scopes, assignment, annotated)
  const right = assignment.childForFieldName("right")
  if (right === null) return null
  const value = throughParentheses(right)
  if (value.type === "none") return undefined
  const constructed = constructedClassOf(value)
  if (constructed !== null) return boundAsAtModule(scopes, assignment, constructed)
  if (value.type !== "identifier") return null
  const parameter = scope.bindings.get(value.text)
  const [only, ...more] = parameter ?? []
  return more.length === 0 && only?.by === "parameter" ? typeGivenBy(scopes, scope, only) : null
}

/** The names a class's bases are written with, type arguments and keyword arguments aside. */
export function basesOf(classNode: Node): string[] {
  const superclasses = classNode.childForFieldName("superclasses")
  if (superclasses === null) return []
  return writtenChildren(superclasses).flatMap((written) => {
    const base = throughParentheses(written)
    const named = base.type === "subscript" ? base.childForFieldName("value") : base
    const name = named === null ? null : dottedName(named)
    if (name === null) return []
    return NOT_A_BASE.has(name.slice(name.lastIndexOf(".") + 1)) ? [] : [name]
  })
}

/** The bases a class writes, the typing forms included, each as its name. */
export function writtenBaseNames(classNode: Node): string[] {
  const superclasses = classNode.childForFieldName("superclasses")
  if (superclasses === null) return []
  return writtenChildren(superclasses).flatMap((written) => {
    const base = throughParentheses(written)
    const named = base.type === "subscript" ? base.childForFieldName("value") : base
    const name = named === null ? null : dottedName(named)
    return name === null ? [] : [name]
  })
}

function qualifiedClassName(classNode: Node): string | null {
  const names: string[] = []
  for (let node: Node | null = classNode; node !== null; node = node.parent) {
    if (node.type === "function_definition" || node.type === "lambda") return null
    if (node.type === "class_definition") {
      const name = node.childForFieldName("name")?.text
      if (name === undefined) return null
      names.unshift(name)
    }
  }
  return names.join(".")
}
