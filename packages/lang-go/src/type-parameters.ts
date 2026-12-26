import { type PositionalType, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"
import { declaredNames } from "./ast"
import { canonicalText, unnamedTypeText } from "./canonical-text"

/** The type parameters a declaration writes, `[K comparable, V any]` and `[K, V any]` alike. */
export interface TypeParameters {
  readonly names: readonly string[]
  /** Each name with its constraint. */
  readonly written: readonly string[]
  /** How each constraint reads without the parameter names of the functions in it. */
  readonly positional: readonly PositionalType[]
}

/** The type parameters of a function or a method, which the grammar gives a method none of. */
export function typeParametersOf(definition: Node): TypeParameters {
  const list = definition.childForFieldName("type_parameters")
  if (list !== null) return readTypeParameters(list)
  return OF_METHODS.get(definition.tree)?.get(definition.startIndex) ?? NONE
}

/** The names `typeParametersOf` gives, without reading their constraints. */
export function typeParameterNamesOf(definition: Node): readonly string[] {
  const list = definition.childForFieldName("type_parameters")
  return list === null ? typeParametersOf(definition).names : typeParameterNames(list)
}

/** The names a type parameter list declares: `[K comparable, V any]` declares `K` and `V`. */
export function typeParameterNames(list: Node | null): string[] {
  if (list === null) return []
  return writtenChildren(list).flatMap((declaration) =>
    declaredNames(declaration).map((name) => name.text),
  )
}

export function readTypeParameters(list: Node): TypeParameters {
  const written = constraintsOf(list, canonicalText)
  const names = typeParameterNames(list)
  if (list.descendantsOfType(["function_type", "method_elem"]).length === 0) {
    return { names, written, positional: [] }
  }
  const unnamed = constraintsOf(list, unnamedTypeText)
  const positional = written.map((type, index) => ({ type, positional: unnamed[index] ?? type }))
  return { names, written, positional }
}

/** Gives the methods of `tree` the type parameters it was parsed without, by where each starts. */
export function rememberMethodTypeParameters(
  tree: Tree,
  byStart: ReadonlyMap<number, TypeParameters>,
): void {
  OF_METHODS.set(tree, byStart)
}

const OF_METHODS = new WeakMap<Tree, ReadonlyMap<number, TypeParameters>>()

const NONE: TypeParameters = { names: [], written: [], positional: [] }

function constraintsOf(list: Node, textOf: (type: Node) => string): string[] {
  return writtenChildren(list).flatMap((declaration) => {
    const constraint = declaration.childForFieldName("type")
    const text = constraint === null ? "" : ` ${textOf(constraint)}`
    return declaredNames(declaration).map((name) => `${name.text}${text}`)
  })
}
