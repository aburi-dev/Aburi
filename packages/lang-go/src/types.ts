import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { declaredNames } from "./ast"

/** The types the universe block declares, which no package spells. */
export const PREDECLARED_TYPES: ReadonlySet<string> = new Set([
  "any",
  "bool",
  "byte",
  "comparable",
  "complex64",
  "complex128",
  "error",
  "float32",
  "float64",
  "int",
  "int8",
  "int16",
  "int32",
  "int64",
  "rune",
  "string",
  "uint",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "uintptr",
])

/** The functions the universe block declares. */
export const BUILTIN_FUNCTIONS: ReadonlySet<string> = new Set([
  "append",
  "cap",
  "clear",
  "close",
  "complex",
  "copy",
  "delete",
  "imag",
  "len",
  "make",
  "max",
  "min",
  "new",
  "panic",
  "print",
  "println",
  "real",
  "recover",
])

/**
 * The named type a type expression writes, a pointer's and a generic instantiation's base
 * included: `T`, `*T`, `T[int]` and `pkg.T` read `T` or `pkg.T`. Null for any other type, and for a
 * predeclared one or a name `typeParameters` holds.
 */
export function namedTypeOf(
  written: Node | null,
  typeParameters: ReadonlySet<string> = NO_NAMES,
): string | null {
  const base = baseTypeOf(written)
  if (base?.type === "type_identifier") {
    const name = base.text
    return PREDECLARED_TYPES.has(name) || typeParameters.has(name) ? null : name
  }
  const pkg = base?.childForFieldName("package")
  const name = base?.childForFieldName("name")
  return pkg == null || name == null ? null : `${pkg.text}.${name.text}`
}

/**
 * The name an embedded field is read by: its type's own, a predeclared type's included. Null for a
 * name `typeParameters` holds, which Go does not let a struct embed.
 */
export function embeddedFieldName(
  written: Node | null,
  typeParameters: ReadonlySet<string>,
): string | null {
  const base = baseTypeOf(written)
  if (base?.type !== "type_identifier") return base?.childForFieldName("name")?.text ?? null
  return typeParameters.has(base.text) ? null : base.text
}

// The `type_identifier` or `qualified_type` a type expression names past a pointer, parentheses
// and type arguments; null for any other type.
function baseTypeOf(written: Node | null): Node | null {
  let node = written
  while (node !== null) {
    switch (node.type) {
      case "pointer_type":
      case "parenthesized_type":
        node = writtenChildren(node).at(-1) ?? null
        continue
      case "generic_type":
        node = node.childForFieldName("type")
        continue
      case "type_identifier":
      case "qualified_type":
        return node
      default:
        return null
    }
  }
  return null
}

const NO_NAMES: ReadonlySet<string> = new Set()

/** The names a type parameter list declares: `[K comparable, V any]` declares `K` and `V`. */
export function typeParameterNames(list: Node | null): string[] {
  if (list === null) return []
  return writtenChildren(list).flatMap((declaration) =>
    declaredNames(declaration).map((name) => name.text),
  )
}

/** The type a value is constructed as: `T{…}`, `&T{…}` and `new(T)` construct `T`. */
export function constructedTypeOf(value: Node, typeParameters: ReadonlySet<string>): string | null {
  switch (value.type) {
    case "composite_literal":
      return namedTypeOf(value.childForFieldName("type"), typeParameters)
    case "unary_expression": {
      const operand = value.childForFieldName("operand")
      return value.childForFieldName("operator")?.type === "&" &&
        operand?.type === "composite_literal"
        ? namedTypeOf(operand.childForFieldName("type"), typeParameters)
        : null
    }
    case "call_expression": {
      const callee = value.childForFieldName("function")
      if (callee?.type !== "identifier" || callee.text !== "new") return null
      const [argument] = writtenChildren(value.childForFieldName("arguments") ?? value)
      return argument === undefined ? null : namedTypeOf(argument, typeParameters)
    }
    default:
      return null
  }
}
