import { compareCodeUnit } from "@aburi/core"
import { type PositionalType, positionalTypesOf, writtenChildren } from "@aburi/tree-sitter-support"
import type { ReturnedValue, Signature } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { isSelfParameter, nameIn, WILDCARD } from "./ast"
import { declarationsIn } from "./attributes"
import { canonicalText, unnamedTypeText } from "./canonical-text"
import { fallibleTypeOf, typeContextOf } from "./types"

/** A function's or a method's signature; a method's `self` is its receiver, none of its inputs. */
export function buildSignature(definition: Node): Signature {
  const receiver = receiverOf(definition)
  return {
    inputs: parametersOf(definition).map(({ name, type }) => ({
      name,
      type: type === null ? "" : canonicalText(type),
    })),
    outputs: outputsOf(definition),
    throws: [],
    async: isAsync(definition),
    generator: false,
    ...(receiver === null ? {} : { receiver, receiverName: "self" }),
    typeParameters: typeParametersOf(definition),
    ...positionalTypesOf(typesWithoutNames(definition)),
  }
}

function typesWithoutNames(definition: Node): PositionalType[] {
  const named = typeParametersOf(definition)
  const unnamed = typeParametersOf(definition, unnamedTypeText)
  const types = [
    ...parametersOf(definition).map(({ type }) => type),
    definition.childForFieldName("return_type"),
  ]
  return [
    ...named.map((type, index) => ({ type, positional: unnamed[index] ?? type })),
    ...types.flatMap((type) =>
      type === null ? [] : [{ type: canonicalText(type), positional: unnamedTypeText(type) }],
    ),
  ]
}

interface Parameter {
  readonly name: string
  readonly type: Node | null
}

function parametersOf(definition: Node): Parameter[] {
  const list = definition.childForFieldName("parameters")
  return (list === null ? [] : writtenChildren(list)).flatMap((parameter): Parameter[] => {
    if (isSelfParameter(parameter) || parameter.type === "attribute_item") return []
    if (parameter.type !== "parameter") return [{ name: WILDCARD, type: parameter }]
    const pattern = parameter.childForFieldName("pattern")
    const name = pattern === null ? WILDCARD : canonicalText(pattern)
    return [{ name, type: parameter.childForFieldName("type") }]
  })
}

function selfParameterOf(definition: Node): Node | null {
  const list = definition.childForFieldName("parameters")
  return list === null ? null : (writtenChildren(list).find(isSelfParameter) ?? null)
}

// A `mut` in front of `self` lets the body assign it, and is no part of what a caller hands over.
function receiverOf(definition: Node): string | null {
  const parameter = selfParameterOf(definition)
  if (parameter === null) return null
  const [first] = parameter.children
  const from = first?.type === "mutable_specifier" ? first.endIndex : parameter.startIndex
  return canonicalText(parameter, from)
}

// `()` gives back nothing, as a function written without a return type does.
function outputsOf(definition: Node): string[] {
  const type = definition.childForFieldName("return_type")
  if (type === null || type.type === "unit_type") return []
  return [canonicalText(type)]
}

export function isAsync(definition: Node): boolean {
  const modifiers = writtenChildren(definition).find((child) => child.type === "function_modifiers")
  return modifiers?.children.some((child) => child?.type === "async") === true
}

/** The type parameters as written, then the predicates of the `where` clause. */
export function typeParametersOf(
  item: Node,
  textOf: (type: Node) => string = (type) => canonicalText(type),
): string[] {
  const list = item.childForFieldName("type_parameters")
  const parameters =
    list === null ? [] : writtenChildren(list).map((parameter) => textOf(parameter))
  const where = writtenChildren(item).find((child) => child.type === "where_clause")
  const predicates =
    where === undefined
      ? []
      : writtenChildren(where).map((predicate) => `where ${textOf(predicate)}`)
  return [...parameters, ...predicates]
}

/**
 * What a call of the function gives back, through `?` and `unwrap()`: a named type, or for a
 * method giving back `Self` the receiver it is called on. None for any other type.
 */
export function returnedValueOf(definition: Node): ReturnedValue | null {
  const type = definition.childForFieldName("return_type")
  if (type === null) return null
  if (selfParameterOf(definition) !== null && namesSelf(type)) return { self: true }
  const name = fallibleTypeOf(type, typeContextOf(definition))
  return name === null ? null : { type: name }
}

// `Self`, `&Self` and `&mut Self`: what a builder's method gives back.
function namesSelf(type: Node): boolean {
  let node: Node | null = type
  while (node?.type === "reference_type") node = node.childForFieldName("type")
  return node?.type === "type_identifier" && node.text === "Self"
}

/** One variant of an enum, as its constructor writes it: `Circle(f64)`, `Rect { w: f64 }`, `Unit`. */
export interface Variant {
  readonly name: string
  /** The attributes above it, as written. */
  readonly attributes: readonly string[]
  readonly text: string
  /** The variant holds data: a tuple or a struct of fields. */
  readonly payload: boolean
}

export function variantsOf(enumItem: Node): Variant[] {
  const list = enumItem.childForFieldName("body")
  return (list === null ? [] : declarationsIn(list)).flatMap(
    ({ node: variant, attributes }): Variant[] => {
      if (variant.type !== "enum_variant") return []
      const name = nameIn(variant)
      if (name === undefined) return []
      const body = variant.childForFieldName("body")
      const value = variant.childForFieldName("value")
      const fields = body === null ? "" : ` ${canonicalText(body)}`.replace(/^ \(/, "(")
      const discriminant = value === null ? "" : ` = ${canonicalText(value)}`
      return [
        {
          name,
          attributes,
          text: `${name}${fields}${discriminant}`,
          payload: body !== null && writtenChildren(body).length > 0,
        },
      ]
    },
  )
}

/**
 * An enum's signature: its variants are its constructors, sorted by name since they are
 * unordered, and its type parameters are its own.
 */
export function enumSignature(enumItem: Node): Signature {
  return {
    inputs: [],
    outputs: variantsOf(enumItem)
      .sort((a, b) => compareCodeUnit(a.name, b.name))
      .map((variant) => variant.text),
    throws: [],
    async: false,
    generator: false,
    typeParameters: typeParametersOf(enumItem),
  }
}
