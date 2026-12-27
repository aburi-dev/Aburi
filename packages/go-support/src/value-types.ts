import { type Descent, descend, resultOf } from "@aburi/core"
import {
  oncePerNode,
  throughParentheses,
  walkedOnce,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { declaredNames, expressionsOf } from "./ast"
import { type Binding, lookupName, type NameLookup, scopesOf } from "./scopes"
import { baseTypeOf, embeddedFieldName, namedTypeOf } from "./types"
import { allocatedBy, constructedType } from "./values"

/** The type a name is declared with, or constructed as: a parameter's, a variable's, a receiver's. */
export function declaredType(found: NameLookup, name: string): Node | null {
  const binding = bindingOf(found, name)
  if (binding === null || binding.variadic || binding.kind === "type") return null
  if (binding.type !== null || binding.value === null) return binding.type
  return constructedType(throughParentheses(binding.value))
}

/** The variable or the constant a name is, one the file declares at its top level included. */
export function bindingOf(found: NameLookup, name: string): Binding | null {
  if (found.where === "local") return found.binding
  if (found.where !== "file") return null
  const [only, ...more] = found.declarations
  if (only === undefined || more.length > 0) return null
  const kind = SPEC_KINDS.get(only.type)
  return kind === undefined ? null : specBinding(only, name, kind)
}

const SPEC_KINDS: ReadonlyMap<string, "var" | "const"> = new Map([
  ["var_spec", "var"],
  ["const_spec", "const"],
])

// A package-level declaration read as a binding: its type, and its value where it assigns one per
// name.
function specBinding(spec: Node, name: string, kind: "var" | "const"): Binding {
  const names = declaredNames(spec)
  const values = expressionsOf(spec.childForFieldName("value"))
  const index = names.findIndex((declared) => declared.text === name)
  return {
    name,
    kind,
    visibleFrom: 0,
    type: spec.childForFieldName("type"),
    value: values.length === names.length ? (values[index] ?? null) : null,
    resultOf: null,
    variadic: false,
  }
}

/** Whether a selection, `c.Get`, reads a field of a struct whose type the file writes. */
export function selectsField(selection: Node): boolean {
  return descend(selectedFieldType(selection)) !== null
}

export function isSelection(node: Node): boolean {
  return SELECTIONS.has(node.type)
}

// What the grammar reads `c.Get` as before type arguments, and as an operand.
const SELECTIONS: ReadonlyMap<string, { readonly owner: string; readonly member: string }> =
  new Map([
    ["qualified_type", { owner: "package", member: "name" }],
    ["selector_expression", { owner: "operand", member: "field" }],
  ])

function* selectedFieldType(selection: Node): Descent<Node | null> {
  const written = SELECTIONS.get(selection.type)
  const owner = written === undefined ? null : selection.childForFieldName(written.owner)
  const member = written === undefined ? null : selection.childForFieldName(written.member)
  if (owner === null || member === null) return null
  const type = yield* resultOf(typeReadOff(owner))
  return type === null ? null : fieldTypeOf(type, member.text)
}

/**
 * The type the file writes for a value, whichever of its pointer and what it points to the
 * expression is: a name's, a field's, an element's, or one the expression writes itself.
 */
const typeReadOff: (written: Node) => Descent<Node | null> = walkedOnce(typeReading)

/** `typeReadOff` in full, for a caller of its own. */
export function typeOf(written: Node): Node | null {
  return descend(typeReadOff(written))
}

function* typeReading(written: Node): Descent<Node | null> {
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
    case "package_identifier":
    case "type_identifier": {
      const found = lookupName(scopesOf(node.tree), node, node.text)
      const declared = declaredType(found, node.text)
      if (declared !== null || found.where !== "local" || found.binding.value === null) {
        return declared
      }
      return yield* resultOf(typeReadOff(found.binding.value))
    }
    case "qualified_type":
    case "selector_expression":
      return yield* resultOf(selectedFieldType(node))
    case "index_expression":
    case "generic_type": {
      const held = node.childForFieldName(node.type === "generic_type" ? "type" : "operand")
      const type = held === null ? null : yield* resultOf(typeReadOff(held))
      return type === null ? null : elementType(type)
    }
    case "pointer_type":
    case "parenthesized_type": {
      const held = writtenChildren(node).at(-1)
      return held === undefined ? null : yield* resultOf(typeReadOff(held))
    }
    case "unary_expression": {
      const operand = node.childForFieldName("operand")
      const operator = node.childForFieldName("operator")?.type
      if (operand === null || (operator !== "*" && operator !== "&")) return null
      return yield* resultOf(typeReadOff(operand))
    }
    case "type_assertion_expression":
      return node.childForFieldName("type")
    default: {
      const constructed = constructedType(node)
      if (constructed !== null) return constructed
      const allocated = allocatedBy(node)
      return allocated === null ? null : yield* resultOf(typeReadOff(allocated))
    }
  }
}

function elementType(type: Node): Node | null {
  const literal = literalBehind(type)
  const field = literal === null ? undefined : ELEMENT_FIELDS.get(literal.type)
  return field === undefined ? null : (literal?.childForFieldName(field) ?? null)
}

const ELEMENT_FIELDS: ReadonlyMap<string, string> = new Map([
  ["slice_type", "element"],
  ["array_type", "element"],
  ["implicit_length_array_type", "element"],
  ["map_type", "value"],
])

/**
 * The type of the field `name` reads off a value of the type, one an embedded struct promotes
 * included. Null where a method takes the name first, or the file declares no such field.
 */
export function fieldTypeOf(type: Node, name: string): Node | null {
  const { methods } = scopesOf(type.tree).file
  const read = new Set<number>()
  let level: readonly Node[] = [type]
  while (level.length > 0) {
    const embedded: Node[] = []
    for (const holder of level) {
      if (methods.has(`${namedTypeOf(holder)}.${name}`)) return null
      const struct = literalBehind(holder)
      if (struct?.type !== "struct_type" || read.has(struct.id)) continue
      read.add(struct.id)
      const fields = fieldsOf(struct)
      const found = fields.typeByName.get(name)
      if (found !== undefined) return found
      for (const inner of fields.embedded) embedded.push(inner)
    }
    level = embedded
  }
  return null
}

/**
 * The types a struct of the file embeds, and those they embed in turn, nearest first: whose methods
 * a value of the struct has as its own.
 */
export function embeddedTypesOf(type: Node): readonly Node[] {
  const read = new Set<number>()
  const embedded: Node[] = []
  const embedIn = (holder: Node): void => {
    const struct = literalBehind(holder)
    if (struct?.type !== "struct_type" || read.has(struct.id)) return
    read.add(struct.id)
    for (const inner of fieldsOf(struct).embedded) embedded.push(inner)
  }
  embedIn(type)
  for (const inner of embedded) embedIn(inner)
  return embedded
}

interface Fields {
  readonly typeByName: ReadonlyMap<string, Node>
  /** The types the struct embeds. */
  readonly embedded: readonly Node[]
}

const fieldsOf = oncePerNode((struct): Fields => {
  const typeByName = new Map<string, Node>()
  const embedded: Node[] = []
  const list = writtenChildren(struct).find((child) => child.type === "field_declaration_list")
  for (const declaration of list === undefined ? [] : writtenChildren(list)) {
    const type = declaration.childForFieldName("type")
    if (declaration.type !== "field_declaration" || type === null) continue
    const names = declaredNames(declaration)
    for (const name of names) typeByName.set(name.text, type)
    const promoted = names.length > 0 ? null : embeddedFieldName(type, NO_TYPE_PARAMETERS)
    if (promoted === null) continue
    typeByName.set(promoted, type)
    embedded.push(type)
  }
  return { typeByName, embedded }
})

const NO_TYPE_PARAMETERS: ReadonlySet<string> = new Set()

// The type literal a type is, read through the names the file declares it by.
function literalBehind(type: Node): Node | null {
  const passed = new Set<number>()
  let at = baseTypeOf(type)
  while (at?.type === "type_identifier") {
    const declaration = typeDeclaredAs(at)
    if (declaration === null || passed.has(declaration.id)) return null
    passed.add(declaration.id)
    at = baseTypeOf(declaration.childForFieldName("type"))
  }
  return at
}

function typeDeclaredAs(name: Node): Node | null {
  const found = lookupName(scopesOf(name.tree), name, name.text)
  if (found.where === "local") return found.binding.kind === "type" ? found.binding.type : null
  if (found.where !== "file") return null
  return (
    found.declarations.find(({ type }) => type === "type_spec" || type === "type_alias") ?? null
  )
}
