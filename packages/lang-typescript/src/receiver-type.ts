import { nearestAbove, oncePerNode, parentOf, Unread } from "@aburi/tree-sitter-support"
import type { ReturnedValue, ThisBinding } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild, hasChildOfType, heldValueOf, nameFieldText } from "./ast-helpers"
import { isParameterProperty } from "./class-members"
import { bindingOf, isModuleBinding, type NameBinding, PARAMETER_TYPES } from "./name-binding"
import { callOf } from "./typed-tag"

const THIS_REBINDING_FUNCTIONS: ReadonlySet<string> = new Set([
  "function_expression",
  "function_declaration",
  "generator_function",
  "generator_function_declaration",
])

interface ThisScope {
  readonly classBody: Node
  readonly isStatic: boolean
  /** A method whose `this` parameter declares what `this` is, which need not be the class. */
  readonly declaresThis: boolean
}

export function receiverTypeOf(callee: Node): string | null {
  if (callee.type === "super") return extendedClassOf(callee)
  if (callee.type !== "member_expression") return null
  const receiver = withoutNonNullAssertion(callee.childForFieldName("object"))
  return receiver === null ? null : valueTypeOf(receiver)
}

/** The named type a callee is declared with, where it is itself a name or a field of `this`. */
export function calleeTypeOf(callee: Node): string | null {
  return callee.type === "identifier" || isFieldOfThis(callee) ? valueTypeOf(callee) : null
}

/**
 * What a callee's receiver is read off, where the receiver is a member of it: a name, or a field of
 * `this`. `null` where the receiver is itself the name or the field.
 */
export function receiverRootOf(callee: Node): Node | null {
  if (callee.type !== "member_expression") return null
  const receiver = withoutNonNullAssertion(callee.childForFieldName("object"))
  let root = receiver
  while (root !== null && MEMBER_READS.has(root.type) && !isFieldOfThis(root)) {
    root = withoutNonNullAssertion(root.childForFieldName("object"))
  }
  if (root === null || root.id === receiver?.id) return null
  return root.type === "identifier" || isFieldOfThis(root) ? root : null
}

const MEMBER_READS: ReadonlySet<string> = new Set(["member_expression", "subscript_expression"])

function isFieldOfThis(node: Node): boolean {
  return node.type === "member_expression" && node.childForFieldName("object")?.type === "this"
}

/**
 * The call a name or a field of `this` takes its type from: the one it is initialized with where
 * nothing annotates it. What it is assigned later is of that type too, so it need not be constant.
 */
export function typingCallOf(value: Node): Node | null {
  const declaration = value.type === "identifier" ? declaratorOf(value) : fieldOfThis(value)
  if (declaration === null || !INITIALIZED_DECLARATIONS.has(declaration.type)) return null
  if (declaration.childForFieldName("type") !== null) return null
  const initializer = heldValueOf(declaration)
  return initializer === null ? null : callOf(initializer)
}

const INITIALIZED_DECLARATIONS: ReadonlySet<string> = new Set([
  "variable_declarator",
  "public_field_definition",
])

export function valueTypeOf(receiver: Node): string | null {
  if (receiver.type === "this") return instanceClassOf(receiver)
  if (receiver.type === "super") return extendedClassOf(receiver)
  if (receiver.type === "identifier") return nameTypeOf(receiver)
  if (receiver.type === "new_expression") return constructedClass(receiver)
  const field = fieldOfThis(receiver)
  if (field === null) return null
  const type = PARAMETER_TYPES.has(field.type) ? namedType(field) : fieldType(field)
  const classBody = thisScope(receiver)?.classBody
  return type === null || classBody === undefined || isShadowed(classBody, headOf(type))
    ? null
    : type
}

/** The declaration of the field `this.x` reads: the class's own field, or a parameter property. */
function fieldOfThis(read: Node): Node | null {
  if (!isFieldOfThis(read)) return null
  const field = read.childForFieldName("property")
  const scope = field === null ? null : thisScope(read)
  if (field === null || scope === null || scope.declaresThis) return null
  return declaredField(scope, field.text)
}

// The assertion takes `null` and `undefined` out of the value's type and leaves the rest, which is
// all a receiver's type is read for.
export function withoutNonNullAssertion(node: Node | null): Node | null {
  let value = node
  while (value?.type === "non_null_expression") value = firstNonCommentChild(value)
  return value
}

// A name is a value of the type its one declaration gives it: a parameter's or a variable's
// annotation, or the class a `const` is constructed from, which it holds for as long as it is bound.
export function nameTypeOf(name: Node): string | null {
  const [declaration, ...others] = bindingOf(name, name.text)?.declarations ?? []
  if (declaration === undefined || others.length > 0) return null
  if (declaration.type === "variable_declarator") return heldTypeOf(declaration)
  if (!PARAMETER_TYPES.has(declaration.type)) return null
  if (declaration.childForFieldName("pattern")?.type !== "identifier") return null
  return annotatedType(declaration)
}

export function heldTypeOf(declarator: Node): string | null {
  if (declarator.childForFieldName("name")?.type !== "identifier") return null
  if (declarator.childForFieldName("type") !== null) return annotatedType(declarator)
  return isConst(declarator) ? constructedClass(heldValueOf(declarator)) : null
}

// A `const` with no type of its own holds what its initializer's call gave back.
export function initializingCall(name: Node): Node | null {
  const declarator = declaratorOf(name)
  return declarator === null ? null : heldCall(declarator)
}

/** The one declaration of a variable, where it declares the name alone and not by a pattern. */
function declaratorOf(name: Node): Node | null {
  const [declaration, ...others] = bindingOf(name, name.text)?.declarations ?? []
  if (declaration?.type !== "variable_declarator" || others.length > 0) return null
  return declaration.childForFieldName("name")?.type === "identifier" ? declaration : null
}

export function heldCall(declarator: Node): Node | null {
  if (declarator.childForFieldName("name")?.type !== "identifier") return null
  if (declarator.childForFieldName("type") !== null || !isConst(declarator)) return null
  const value = heldValueOf(declarator)
  return value === null ? null : callOf(value)
}

// A `const` holding a name holds what the module binds under it where the `const` is written.
export function referenceOf(declarator: Node): string | null {
  if (declarator.childForFieldName("name")?.type !== "identifier") return null
  if (declarator.childForFieldName("type") !== null || !isConst(declarator)) return null
  const value = heldValueOf(declarator)
  if (value?.type !== "identifier" && value?.type !== "member_expression") return null
  return moduleClassName(value)
}

// What a function's annotation says a call of it gives back: `this` is the receiver of an instance
// member, whatever class it is a value of, and any other type is the one the module binds under its
// name.
export function returnAnnotationOf(fn: Node): ReturnedValue | null {
  const annotation = fn.childForFieldName("return_type")
  const written = annotation === null ? null : firstNonCommentChild(annotation)
  if (annotation === null || written === null) return null
  const type = withoutNullish(written)
  if (type.type === "this_type") {
    const body = fn.childForFieldName("body")
    return body !== null && instanceClassOf(body) !== null ? { self: true } : null
  }
  const name = typeName(type)
  return name === null || isShadowed(annotation, headOf(name)) ? null : { type: name }
}

function annotatedType(declaration: Node): string | null {
  const type = namedType(declaration)
  return type === null || isShadowed(declaration, headOf(type)) ? null : type
}

function isConst(declarator: Node): boolean {
  const declaration = parentOf(declarator)
  return (
    declaration?.type === "lexical_declaration" &&
    declaration.childForFieldName("kind")?.type === "const"
  )
}

export function constructedClass(value: Node | null): string | null {
  if (value?.type !== "new_expression") return null
  return moduleClassName(value.childForFieldName("constructor"))
}

/** The class a `new` expression constructs, as it writes the name, whatever binds it. */
export function constructedName(value: Node): string | null {
  return value.type === "new_expression" ? dottedName(value.childForFieldName("constructor")) : null
}

// A callback's parameter, a block's `const` or a `catch` clause named after an import hides it.
export function isImportedReceiver(callee: Node): boolean {
  if (callee.type !== "member_expression") return false
  let head = withoutNonNullAssertion(callee.childForFieldName("object"))
  while (head?.type === "member_expression") {
    head = withoutNonNullAssertion(head.childForFieldName("object"))
  }
  if (head?.type !== "identifier") return false
  const binding = bindingOf(head, head.text)
  const [declaration, ...others] = binding?.declarations ?? []
  return (
    binding !== null &&
    isModuleBinding(binding) &&
    others.length === 0 &&
    declaration?.type === "import_statement"
  )
}

export function superclassOf(classNode: Node): string | null {
  const heritage = classNode.namedChildren.find((child) => child?.type === "class_heritage")
  const clause = heritage?.namedChildren.find((child) => child?.type === "extends_clause")
  return moduleClassName(clause?.childForFieldName("value") ?? null)
}

// A type the clause writes as anything but a name, or one a scope between the declaration and the
// module declares, is not the module's to bind.
export function interfacesOf(declaration: Node): string[] {
  const names: string[] = []
  for (const clause of heritageTypeClauses(declaration)) {
    for (const type of clause.namedChildren) {
      if (type === null || type.type === "comment") continue
      const name = typeName(type)
      if (name === null || names.includes(name) || isShadowed(declaration, headOf(name))) continue
      names.push(name)
    }
  }
  return names
}

function heritageTypeClauses(declaration: Node): Node[] {
  if (declaration.type === "interface_declaration") {
    return declaration.namedChildren.filter((child) => child?.type === "extends_type_clause")
  }
  const heritage = declaration.namedChildren.find((child) => child?.type === "class_heritage")
  return (heritage?.namedChildren ?? []).filter((child) => child?.type === "implements_clause")
}

// `new` and `extends` read a value, so the class is the one the module binds under that name only
// when no scope between the expression and the module binds the name to something else.
function moduleClassName(expression: Node | null): string | null {
  const name = expression === null ? null : dottedName(expression)
  if (expression === null || name === null) return null
  const binding = bindingOf(expression, headOf(name))
  return binding === null || isModuleBinding(binding) || isModuleClassItself(binding) ? name : null
}

// In its own body a class declaration's name is the class, which is the module's where the module
// binds the declaration.
function isModuleClassItself(binding: NameBinding): boolean {
  const { scope } = binding
  if (!CLASS_DECLARATIONS.has(scope.type)) return false
  const name = nameFieldText(scope)
  const outer = name === null ? null : bindingOf(scope, name)
  return (
    outer !== null && isModuleBinding(outer) && outer.declarations.some((d) => d.id === scope.id)
  )
}

export function thisBindingAt(node: Node): ThisBinding | null {
  const scope = thisScope(node)
  if (scope === null) return null
  return scope.isStatic ? "class" : "instance"
}

function thisScope(from: Node): ThisScope | null {
  let inParameterDecorator = false
  for (let node = thisBoundaryAbove(from); node !== null; node = thisBoundaryAbove(node)) {
    if (THIS_REBINDING_FUNCTIONS.has(node.type)) return null
    // A parameter's decorator is evaluated with the class, outside the method its list belongs to.
    if (inParameterDecorator || node.type === "decorator") {
      inParameterDecorator = node.type === "decorator"
      continue
    }
    const classBody = parentOf(node)
    if (classBody?.type !== "class_body") return null
    const isStatic = node.type === "class_static_block" || hasChildOfType(node, "static")
    return { classBody, isStatic, declaresThis: hasThisParameter(node) }
  }
  return null
}

const thisBoundaryAbove = nearestAbove(
  (node, child) =>
    THIS_REBINDING_FUNCTIONS.has(node.type) ||
    (node.type === "decorator" && PARAMETER_TYPES.has(parentOf(node)?.type ?? "")) ||
    bindsThisFor(node, child),
)

// In an instance member `this` is a value of the class itself, which a reader binds by its name.
export function instanceClassOf(receiver: Node): string | null {
  const scope = thisScope(receiver)
  if (scope === null || scope.isStatic || scope.declaresThis) return null
  const owner = parentOf(scope.classBody)
  if (owner === null || !CLASS_DECLARATIONS.has(owner.type)) return null
  const name = nameFieldText(owner)
  return name === null || isShadowed(scope.classBody, name) ? null : name
}

// `super` in an instance member, a constructor's `super(…)` included, reads the class the enclosing
// one extends, whatever a `this` parameter says `this` is.
function extendedClassOf(node: Node): string | null {
  const scope = thisScope(node)
  if (scope === null || scope.isStatic) return null
  const owner = parentOf(scope.classBody)
  return owner === null ? null : superclassOf(owner)
}

const CLASS_DECLARATIONS: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
])

function hasThisParameter(member: Node): boolean {
  const parameters = member.childForFieldName("parameters")
  const first = parameters === null ? null : firstNonCommentChild(parameters)
  return first?.childForFieldName("pattern")?.type === "this"
}

// A member's name and decorators are evaluated outside it, with the `this` around the class.
function bindsThisFor(member: Node, child: Node): boolean {
  switch (member.type) {
    case "method_definition":
      return [member.childForFieldName("body"), member.childForFieldName("parameters")].some(
        (part) => part?.id === child.id,
      )
    case "public_field_definition":
      return member.childForFieldName("value")?.id === child.id
    case "class_static_block":
      return true
    default:
      return false
  }
}

function declaredField(scope: ThisScope, name: string): Node | null {
  for (const member of scope.classBody.namedChildren) {
    if (member === null) continue
    if (member.type === "public_field_definition") {
      if (member.childForFieldName("name")?.text !== name) continue
      if (hasChildOfType(member, "static") !== scope.isStatic) continue
      return member
    }
    if (!scope.isStatic && isConstructor(member)) {
      const property = parameterProperty(member, name)
      if (property !== null) return property
    }
  }
  return null
}

// A `readonly` field is assigned again only in its constructor, and only with a value of the type
// its initializer gives it.
function fieldType(field: Node): string | null {
  if (field.childForFieldName("type") !== null) return namedType(field)
  if (!hasChildOfType(field, "readonly")) return null
  return constructedClass(field.childForFieldName("value"))
}

// A reader binds the type's name where the module binds it, so a name a scope between the
// declaration and the module declares is another type there.
function isShadowed(declaration: Node, name: string): boolean {
  let scope = typeScopeAbove(declaration)
  while (scope !== null && !typeNamesOf(scope).has(name)) scope = typeScopeAbove(scope)
  return scope !== null
}

const typeScopeAbove = nearestAbove((node) => typeNamesOf(node).size > 0)

/** The names of the types `node` binds for what it holds, short of the module's own. */
const typeNamesOf = oncePerNode((node): ReadonlySet<string> => {
  const parameters = node.childForFieldName("type_parameters")?.namedChildren ?? []
  const own = node.type === "class" ? [nameFieldText(node)] : []
  const declared = SCOPE_BLOCKS.has(node.type) ? node.namedChildren : []
  return new Set(
    [
      ...parameters.map((parameter) => parameter?.childForFieldName("name")?.text ?? null),
      ...own,
      ...declared.map((child) => (child === null ? null : declaredTypeName(child))),
    ].filter((name) => name !== null),
  )
})

const SCOPE_BLOCKS: ReadonlySet<string> = new Set(["statement_block", "switch_case"])

const TYPE_DECLARATIONS: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
  "interface_declaration",
  "type_alias_declaration",
  "enum_declaration",
  "internal_module",
  "module",
])

const DECLARATION_WRAPPERS: ReadonlySet<string> = new Set([
  "export_statement",
  "ambient_declaration",
])

function declaredTypeName(statement: Node): string | null {
  const declaration = DECLARATION_WRAPPERS.has(statement.type)
    ? (statement.childForFieldName("declaration") ?? firstNonCommentChild(statement))
    : statement
  if (declaration === null) return null
  if (declaration.type === "import_alias") return firstNonCommentChild(declaration)?.text ?? null
  if (!TYPE_DECLARATIONS.has(declaration.type)) return null
  const name = dottedName(declaration.childForFieldName("name"))
  return name === null ? null : headOf(name)
}

function headOf(dotted: string): string {
  const dot = dotted.indexOf(".")
  return dot < 0 ? dotted : dotted.slice(0, dot)
}

function isConstructor(member: Node): boolean {
  return (
    member.type === "method_definition" &&
    member.childForFieldName("name")?.text === "constructor" &&
    !hasChildOfType(member, "static")
  )
}

function parameterProperty(construction: Node, name: string): Node | null {
  const parameters = construction.childForFieldName("parameters")?.namedChildren ?? []
  for (const parameter of parameters) {
    if (parameter === null) continue
    if (parameter.childForFieldName("pattern")?.text !== name) continue
    return isParameterProperty(parameter) ? parameter : null
  }
  return null
}

function namedType(declaration: Node): string | null {
  const annotation = declaration.childForFieldName("type")
  const type = annotation === null ? null : firstNonCommentChild(annotation)
  return type === null ? null : typeName(withoutNullish(type))
}

// `T | undefined` and `T | null` hold a `T` whenever a member can be called on them.
function withoutNullish(type: Node): Node {
  if (type.type !== "union_type") return type
  const members = unionMembers(type).filter((member) => !isNullish(member))
  return members.length === 1 && members[0] !== undefined ? members[0] : type
}

function unionMembers(type: Node): Node[] {
  const members: Node[] = []
  const unread = new Unread(type.namedChildren)
  for (const member of unread) {
    if (member.type === "union_type") unread.add(member.namedChildren)
    else if (member.type !== "comment") members.push(member)
  }
  return members
}

function isNullish(type: Node): boolean {
  const value = type.type === "literal_type" ? firstNonCommentChild(type) : null
  return value?.type === "null" || value?.type === "undefined"
}

function typeName(type: Node): string | null {
  let at: Node | null = type
  while (at?.type === "generic_type") at = at.childForFieldName("name")
  return dottedName(at)
}

const NAME_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
])

const DOTTED_NAME_FIELDS: ReadonlyMap<string, { qualifier: string; name: string }> = new Map([
  ["nested_identifier", { qualifier: "object", name: "property" }],
  ["nested_type_identifier", { qualifier: "module", name: "name" }],
  ["member_expression", { qualifier: "object", name: "property" }],
])

// Read off the name's parts rather than its text, which keeps the spaces and comments around a `.`.
function dottedName(node: Node | null): string | null {
  const names: string[] = []
  let at = node
  while (at !== null && !NAME_TYPES.has(at.type)) {
    const fields = DOTTED_NAME_FIELDS.get(at.type)
    if (fields === undefined) return null
    const name = at.childForFieldName(fields.name)
    if (name === null || !NAME_TYPES.has(name.type)) return null
    names.push(name.text)
    at = at.childForFieldName(fields.qualifier)
  }
  return at === null ? null : [at.text, ...names.reverse()].join(".")
}
