import {
  argumentsOf,
  expressionOf,
  identifierName,
  lookupName,
  scopesOf,
  tailOf,
} from "@aburi/rust-support"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

/** A method a chain calls, `layer` of `get(show).layer(auth)`. */
export interface Link {
  readonly name: string
  readonly args: readonly Node[]
}

/** What a chain of method calls starts from, and what it calls, first to last. */
export interface Chain {
  readonly start: Node
  readonly links: readonly Link[]
}

const NAMES_FOLLOWED = 8

/** Reads a chain back to what it starts from, through each name the function holds a part of it under. */
export function chainOf(written: Node): Chain {
  const links: Link[] = []
  let node = readThrough(written)
  for (let followed = 0; ; ) {
    const link = linkAt(node)
    if (link !== null) {
      if (!GIVES_THE_SAME.has(link.name)) links.push(link)
      node = readThrough(link.on)
      continue
    }
    const held = followed++ < NAMES_FOLLOWED ? heldBy(node) : null
    if (held === null) return { start: node, links: links.reverse() }
    node = readThrough(held)
  }
}

const GIVES_THE_SAME: ReadonlySet<string> = new Set(["clone", "unwrap", "expect", "to_owned"])

/** The method call a node is, and the value it is made on; null for a call of a function. */
export function linkAt(node: Node): (Link & { readonly on: Node }) | null {
  if (node.type !== "call_expression") return null
  const callee = calleeOf(node)
  const on = callee.type === "field_expression" ? callee.childForFieldName("value") : null
  const method = callee.childForFieldName("field")
  if (on === null || method === null) return null
  return { on, name: identifierName(method), args: argumentsOf(node) }
}

/** What a call calls, `from_fn` for `from_fn::<S, T>(auth)`. */
export function calleeOf(call: Node): Node {
  const written = throughParentheses(call.childForFieldName("function") ?? call)
  if (written.type !== "generic_function") return written
  return written.childForFieldName("function") ?? written
}

/** `x` of `&x`, `*x`, `x?` and `x.await`, which do to a value nothing a route shows. */
export function readThrough(written: Node): Node {
  let node = throughParentheses(written)
  while (TRANSPARENT.has(node.type)) {
    const inner = writtenChildren(node).find((child) => child.type !== "mutable_specifier")
    if (inner === undefined) return node
    node = throughParentheses(inner)
  }
  return node
}

const TRANSPARENT: ReadonlySet<string> = new Set([
  "reference_expression",
  "unary_expression",
  "try_expression",
  "await_expression",
])

/** What a `let` of the function gives a name. */
function heldBy(node: Node): Node | null {
  if (node.type !== "identifier") return null
  const found = lookupName(scopesOf(node.tree), node, identifierName(node))
  return found.where === "local" ? found.binding.value : null
}

/** The expressions that give what one of several values they are written with is. */
export const BRANCHES: ReadonlySet<string> = new Set(["block", "if_expression", "match_expression"])

/** What a block or a branching expression gives, one value for each of its branches. */
export function branchesOf(node: Node): Node[] {
  switch (node.type) {
    case "block": {
      const tail = tailOf(node)
      return tail === null ? [] : [expressionOf(tail)]
    }
    case "if_expression": {
      const alternative = node.childForFieldName("alternative")
      const otherwise = alternative === null ? [] : writtenChildren(alternative)
      const consequence = node.childForFieldName("consequence")
      return [...(consequence === null ? [] : [consequence]), ...otherwise]
    }
    default: {
      const arms = node.childForFieldName("body")
      return (arms === null ? [] : writtenChildren(arms)).flatMap(
        (arm) => arm.childForFieldName("value") ?? [],
      )
    }
  }
}
