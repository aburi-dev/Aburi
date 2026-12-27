import { type PositionalType, positionalTypesOf, writtenChildren } from "@aburi/tree-sitter-support"
import type { ReturnedValue, Signature } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { BLANK, declaredNames } from "./ast"
import { canonicalText, unnamedTypeText } from "./canonical-text"
import { receiverTypeParameters } from "./scopes"
import { typeParameterNamesOf, typeParametersOf } from "./type-parameters"
import { namedTypeOf } from "./types"

/** A function's or a method's signature; a method's receiver is none of its inputs. */
export function buildSignature(definition: Node): Signature {
  const receiver = receiverOf(definition)
  const parameters = parametersOf(definition.childForFieldName("parameters"))
  const results = resultTypesOf(definition)
  const typeParameters = typeParametersOf(definition)
  return {
    inputs: parameters.map(({ name, type, variadic }) => ({
      name,
      type: canonicalText(type),
      ...(variadic ? { rest: true as const } : {}),
    })),
    outputs: results.map((type) => canonicalText(type)),
    throws: [],
    async: false,
    generator: false,
    ...(receiver === null ? {} : receiver),
    typeParameters: [...typeParameters.written],
    ...positionalTypesOf([
      ...typeParameters.positional,
      ...[...parameters.map(({ type }) => type), ...results].map(withoutNames),
    ]),
  }
}

/**
 * Whether a method works on the value it is called on or on a copy of it, and the name it reads it
 * by. Its type is the one the method is named under, so a renamed type moves no method's contract.
 */
function receiverOf(definition: Node): Pick<Signature, "receiver" | "receiverName"> | null {
  const list = definition.childForFieldName("receiver")
  const [receiver] = list === null ? [] : writtenChildren(list)
  if (receiver === undefined) return null
  let type = receiver.childForFieldName("type")
  while (type?.type === "parenthesized_type") type = writtenChildren(type)[0] ?? null
  const [name] = declaredNames(receiver)
  return {
    receiver: type?.type === "pointer_type" ? "pointer" : "value",
    ...(name === undefined || name.text === BLANK ? {} : { receiverName: name.text }),
  }
}

function withoutNames(node: Node): PositionalType {
  const type = canonicalText(node)
  return { type, positional: namesParameters(node) ? unnamedTypeText(node) : type }
}

function namesParameters(type: Node): boolean {
  return type.descendantsOfType(["function_type", "method_elem"]).length > 0
}

interface Parameter {
  readonly name: string
  readonly type: Node
  readonly variadic: boolean
}

// `a, b int` declares two parameters of one type; a parameter written without a name is `_`.
function parametersOf(list: Node | null): Parameter[] {
  if (list === null) return []
  return writtenChildren(list).flatMap((declaration): Parameter[] => {
    const type = declaration.childForFieldName("type")
    if (type === null) return []
    const variadic = declaration.type === "variadic_parameter_declaration"
    const names = declaredNames(declaration).map((name) => name.text)
    return (names.length === 0 ? [BLANK] : names).map((name) => ({ name, type, variadic }))
  })
}

/** The types a function gives back, one for each result, a named result's included. */
export function resultTypesOf(definition: Node): Node[] {
  const result = definition.childForFieldName("result")
  if (result === null) return []
  if (result.type !== "parameter_list") return [result]
  return parametersOf(result).map((parameter) => parameter.type)
}

/**
 * The named type a call of the function gives back first: `(*Repo, error)` gives `Repo`. None for
 * a predeclared type, a type parameter, or any other type.
 */
export function returnedValueOf(definition: Node): ReturnedValue | null {
  const [first] = resultTypesOf(definition)
  if (first === undefined) return null
  const typeParameters = new Set([
    ...typeParameterNamesOf(definition),
    ...receiverTypeParameters(definition.childForFieldName("receiver")),
  ])
  const type = namedTypeOf(first, typeParameters)
  return type === null ? null : { type }
}
