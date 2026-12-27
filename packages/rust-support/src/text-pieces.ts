import { throughParentheses } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { identifierName } from "./ast"
import { argumentsOf, literalOf, macroNameOf } from "./calls"
import { lookupName, scopesOf } from "./scopes"
import { stringValueOf } from "./strings"

// A file that does not compile can write constants in a ring.
const CONSTANTS_FOLLOWED = 8

interface Unspelled {
  readonly node: Node
  readonly followed: number
}

/**
 * The text an expression holds, a constant of the file's and a name the function holds read as its
 * value, and null for each piece the file does not spell.
 */
export function textPieces(written: Node): readonly (string | null)[] {
  const pieces: (string | null)[] = []
  const unread: (Unspelled | string | null)[] = [{ node: written, followed: 0 }]
  for (let next = unread.pop(); next !== undefined; next = unread.pop()) {
    if (next === null || typeof next === "string") {
      pieces.push(next)
      continue
    }
    const { followed } = next
    const node = throughParentheses(next.node)
    const literal = literalOf(node)
    if (literal !== null) {
      pieces.push(literal)
      continue
    }
    const parts = followed < CONSTANTS_FOLLOWED ? partsOf(node) : null
    if (parts === null) pieces.push(null)
    else {
      const held = parts.map((part) =>
        part === null || typeof part === "string" ? part : { node: part, followed: followed + 1 },
      )
      unread.push(...held.reverse())
    }
  }
  return pieces
}

/** What an expression puts together a text of: texts, other expressions, and null for neither. */
function partsOf(node: Node): readonly (Node | string | null)[] | null {
  switch (node.type) {
    case "reference_expression": {
      const value = node.childForFieldName("value")
      return value === null ? null : [value]
    }
    case "identifier":
      return [valueNamed(identifierName(node), node)]
    case "macro_invocation": {
      const [first, ...rest] = argumentsOf(node)
      const macro = macroNameOf(node)
      if (first === undefined) return null
      if (macro === "concat") return [first, ...rest]
      return macro === "format" ? formatted(first, rest, node) : null
    }
    default:
      return null
  }
}

/** What a constant of the file's or a `let` of the function's gives a name; null where neither does. */
export function valueNamed(name: string, at: Node): Node | null {
  const found = lookupName(scopesOf(at.tree), at, name)
  if (found.where === "local") return found.binding.kind === "let" ? found.binding.value : null
  if (found.where !== "item") return null
  const [declared, ...more] = found.declarations
  if (declared === undefined || more.length > 0 || !CONSTANTS.has(declared.type)) return null
  return declared.childForFieldName("value")
}

const CONSTANTS: ReadonlySet<string> = new Set(["const_item", "static_item"])

// `{{` and `}}` write a brace; anything else in braces stands for an argument.
const FORMAT_PIECE = /\{\{|\}\}|\{(?<name>[^{}:]*)(?::[^{}]*)?\}|[^{}]+/g

function formatted(
  template: Node,
  args: readonly Node[],
  call: Node,
): readonly (Node | string | null)[] | null {
  const text = stringValueOf(template)
  if (text === null) return null
  let next = 0
  return [...text.matchAll(FORMAT_PIECE)].map(([piece, name]) => {
    if (name === undefined) return piece === "{{" ? "{" : piece === "}}" ? "}" : piece
    if (name === "") return args[next++] ?? null
    return /^\d+$/.test(name) ? (args[Number(name)] ?? null) : valueNamed(name, call)
  })
}
