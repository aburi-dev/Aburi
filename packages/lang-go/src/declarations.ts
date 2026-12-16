import { walkDescendants } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { declaredNames, expressionsOf, specsOf } from "./ast"
import { isRecordedCall } from "./calls"

/** The expression a spec gives `name`, and for a constant the `iota` it is read with. */
export interface DeclaredValue {
  readonly value: Node
  readonly iota: number | null
}

/**
 * The value a `var` or `const` spec declares `name` with. A constant written without one repeats
 * the expressions of the last spec of its declaration that has them, read with its own `iota`.
 */
export function declaredValueOf(spec: Node, name: string): DeclaredValue | null {
  const index = declaredNames(spec).findIndex((declared) => declared.text === name)
  if (index < 0) return null
  if (spec.type === "var_spec") {
    const value = valueAt(spec, index)
    return value === null ? null : { value, iota: null }
  }
  if (spec.type !== "const_spec") return null
  const declaration = constDeclarationOf(spec)
  const specs = declaration === null ? [spec] : specsOf(declaration, "const_spec")
  const position = specs.findIndex((written) => written.id === spec.id)
  for (let at = position; at >= 0; at--) {
    const written = specs[at]
    if (written === undefined || written.childForFieldName("value") === null) continue
    const value = valueAt(written, index)
    return value === null ? null : { value, iota: position }
  }
  return null
}

function constDeclarationOf(spec: Node): Node | null {
  let parent = spec.parent
  while (parent !== null && parent.type !== "const_declaration") parent = parent.parent
  return parent
}

function valueAt(spec: Node, index: number): Node | null {
  const values = expressionsOf(spec.childForFieldName("value"))
  return values.length === declaredNames(spec).length ? (values[index] ?? null) : null
}

/** Whether a value runs code when the package is initialized: it calls, receives or holds a function. */
export function holdsCode(value: Node): boolean {
  if (runsCode(value)) return true
  for (const node of walkDescendants(value)) if (runsCode(node)) return true
  return false
}

function runsCode(node: Node): boolean {
  if (node.type === "func_literal") return true
  if (node.type === "unary_expression") return node.childForFieldName("operator")?.type === "<-"
  return isRecordedCall(node)
}
