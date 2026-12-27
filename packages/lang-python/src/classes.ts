import { dottedName, qualifiedClassName, targetsWithin } from "@aburi/python-support"
import { throughParentheses, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { constructedClassOf, namedTypeOf } from "./annotations"
import {
  type Binding,
  boundAsAtModule,
  classConstructedThroughReceiver,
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
  /** By member, the call its only assignment holds the result of, where no type is known for it. */
  readonly memberCalls: ReadonlyMap<string, Node>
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
  const assigned = new Map<string, AssignedValue[]>()
  const assign = (name: string, value: AssignedValue | null) => {
    if (value === null) return
    const values = assigned.get(name)
    if (values === undefined) assigned.set(name, [value])
    else values.push(value)
  }
  const declarations = new Map<string, Node>()
  // An annotation without a value gives the name a type and no value, so the class does not hide
  // a member it inherits by it.
  const note = (name: string, value: AssignedValue | null, declaration: Node | null) => {
    if (declaration !== null && isAnnotationAlone(declaration)) annotatedOnly.add(name)
    else members.add(name)
    assign(name, value)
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
          field ? valueOfBinding(scopes, classScope, binding) : UNTYPED,
          field ? statementOf(binding.at) : null,
        )
      }
    }
  }
  const selfAssigned = new Map<string, Node>()
  for (const method of methods.sort((a, b) => a.startIndex - b.startIndex)) {
    for (const { name, statement, value } of receiverAssignments(method)) {
      if (statement !== null && isAnnotationAlone(statement)) annotatedOnly.add(name)
      else members.add(name)
      assign(name, value)
      if (statement !== null && !selfAssigned.has(name)) selfAssigned.set(name, statement)
    }
  }
  const memberTypes = new Map<string, string>()
  const memberCalls = new Map<string, Node>()
  for (const [name, values] of assigned) {
    const [first, ...rest] = values
    if (first === undefined) continue
    if (first.type !== null) {
      if (rest.every(({ type }) => type === first.type)) memberTypes.set(name, first.type)
    } else if (first.call !== null && rest.length === 0) {
      memberCalls.set(name, first.call)
    }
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
    memberCalls,
    fields,
  }
}

/** What an assignment says of the member it sets: its one named type, or the call it holds. */
interface AssignedValue {
  readonly type: string | null
  readonly call: Node | null
}

const UNTYPED: AssignedValue = { type: null, call: null }

// `None` sets a member no value yet, so it neither gives the member a type nor takes one away.
function valueOfBinding(scopes: Scopes, scope: Scope, binding: Binding): AssignedValue | null {
  const type = typeGivenBy(scopes, scope, binding)
  if (binding.type !== undefined || type !== null) return { type, call: null }
  const right = binding.at.childForFieldName("right")
  if (right !== null && throughParentheses(right).type === "none") return null
  return { type: null, call: binding.call ?? null }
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
  /** The assignment statement; null for a target a `for` or a `with` gives its value. */
  readonly statement: Node | null
  /** Null where the value says nothing either way, as `None` does. */
  readonly value: AssignedValue | null
}

// What a method gives a member of its receiver, `self.x = …`, and of nothing that rebinds it.
function receiverAssignments(method: Node): ReceiverAssignment[] {
  const scopes = scopesOf(method.tree)
  const body = method.childForFieldName("body")
  const scope = body === null ? null : scopes.scopeOf(body)
  const receiver = scope?.method?.receiver
  if (body === null || scope === null || receiver === undefined) return []
  const out: ReceiverAssignment[] = []
  for (const node of walkDescendants(body)) {
    const field = TARGET_FIELDS.get(node.type)
    const targets = field === undefined ? null : node.childForFieldName(field)
    if (targets === null) continue
    for (const target of assignedAttributes(targets)) {
      const object = target.childForFieldName("object")
      const attribute = target.childForFieldName("attribute")
      if (object?.type !== "identifier" || object.text !== receiver || attribute === null) continue
      const found = lookupName(scopes, object, receiver)
      if (found.where !== "local" || found.scope.node.id !== method.id) continue
      const single = target.id === throughParentheses(targets).id
      out.push({
        name: attribute.text,
        statement: ASSIGNMENTS.has(node.type) ? statementOf(node) : null,
        value: single && node.type === "assignment" ? valueAssigned(node, scopes, scope) : UNTYPED,
      })
    }
  }
  return out
}

const ASSIGNMENTS: ReadonlySet<string> = new Set(["assignment", "augmented_assignment"])

// By what gives a target its value, the field the target is written in.
const TARGET_FIELDS: ReadonlyMap<string, string> = new Map([
  ...[...ASSIGNMENTS, "for_statement", "for_in_clause"].map((type) => [type, "left"] as const),
  ["as_pattern", "alias"],
])

function assignedAttributes(targets: Node): Node[] {
  return targetsWithin(targets, UNPACKING_TARGETS).filter((target) => target.type === "attribute")
}

const UNPACKING_TARGETS: ReadonlySet<string> = new Set([
  "as_pattern_target",
  "pattern_list",
  "tuple_pattern",
  "list_pattern",
  "expression_list",
  "tuple",
  "list",
])

// An annotation that names no one type leaves it to the value, as a binding's type does.
function valueAssigned(assignment: Node, scopes: Scopes, scope: Scope): AssignedValue | null {
  const annotation = assignment.childForFieldName("type")
  const annotated = annotation === null ? null : namedTypeOf(annotation)
  if (annotated !== null) return typed(boundAsAtModule(scopes, assignment, annotated))
  const right = assignment.childForFieldName("right")
  if (right === null) return UNTYPED
  const value = throughParentheses(right)
  if (value.type === "none") return null
  const constructed = constructedClassOf(value)
  if (constructed !== null) return typed(boundAsAtModule(scopes, assignment, constructed))
  if (value.type === "call") {
    const owner = classConstructedThroughReceiver(scopes, value)
    return owner === null ? { type: null, call: value } : typed(qualifiedClassName(owner))
  }
  if (value.type !== "identifier") return UNTYPED
  const parameter = scope.bindings.get(value.text)
  const [only, ...more] = parameter ?? []
  const passed = more.length === 0 && only?.by === "parameter"
  return passed ? typed(typeGivenBy(scopes, scope, only)) : UNTYPED
}

function typed(type: string | null): AssignedValue {
  return { type, call: null }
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
