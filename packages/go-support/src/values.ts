import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { lookupName, type NameLookup, scopesOf } from "./scopes"

/** The values the universe block declares. */
export const PREDECLARED_VALUES: ReadonlySet<string> = new Set(["true", "false", "nil", "iota"])

/**
 * Whether the expression is known to be a value, which Go can neither convert to nor instantiate:
 * a variable or constant the function or the file declares, a constructed or asserted value, a
 * call's result, a selection off any of them, an element of one or what it points to. The grammar
 * writes some of them as types, `*p` as a pointer and `xs[i]` as an instantiation.
 */
export function namesValue(written: Node | null): boolean {
  let node = written === null ? null : throughParentheses(written)
  for (let held = heldIn(node); held !== null; held = heldIn(node)) node = throughParentheses(held)
  switch (node?.type) {
    case "identifier":
    case "package_identifier":
    case "type_identifier": {
      const found = lookupName(scopesOf(node.tree), node, node.text)
      return found.where === "unbound" ? PREDECLARED_VALUES.has(node.text) : declaresValue(found)
    }
    case "call_expression":
    case "composite_literal":
    case "type_assertion_expression":
      return true
    default:
      return false
  }
}

// What an element, a member or a dereference is read from, which is a value where it is one. A
// name nothing binds is not known to be: an import can bind another name than its path gives.
function heldIn(node: Node | null): Node | null {
  switch (node?.type) {
    case "qualified_type":
      return node.childForFieldName("package")
    case "selector_expression":
    case "index_expression":
      return node.childForFieldName("operand")
    case "generic_type":
      return node.childForFieldName("type")
    case "pointer_type":
    case "parenthesized_type":
      return writtenChildren(node).at(-1) ?? null
    case "unary_expression":
      return node.childForFieldName("operator")?.type === "*"
        ? node.childForFieldName("operand")
        : null
    default:
      return null
  }
}

function declaresValue(found: NameLookup): boolean {
  switch (found.where) {
    case "local":
      return found.binding.kind !== "type"
    case "file":
      return found.declarations.some(
        (declaration) => declaration.type === "var_spec" || declaration.type === "const_spec",
      )
    default:
      return false
  }
}

/** What the builtin `new` is given: the `T` of `new(T)`, or the value of `new(v)`. */
export function allocatedBy(call: Node): Node | null {
  const callee = call.childForFieldName("function")
  if (call.type !== "call_expression" || callee?.type !== "identifier") return null
  if (callee.text !== "new") return null
  if (lookupName(scopesOf(call.tree), callee, callee.text).where !== "unbound") return null
  const [only, ...more] = writtenChildren(call.childForFieldName("arguments") ?? call)
  return only === undefined || more.length > 0 ? null : throughParentheses(only)
}

/** The type a value is constructed as: `T{…}`, `&T{…}`, `new(T)` and `new(T{…})` construct `T`. */
export function constructedType(value: Node): Node | null {
  const allocated = allocatedBy(value)
  if (allocated !== null && allocated.type !== "composite_literal") {
    return namesValue(allocated) ? null : allocated
  }
  const addressed =
    value.type === "unary_expression" && value.childForFieldName("operator")?.type === "&"
  const literal = allocated ?? (addressed ? value.childForFieldName("operand") : value)
  return literal?.type === "composite_literal" ? literal.childForFieldName("type") : null
}
