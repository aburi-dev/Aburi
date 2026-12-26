import {
  type GivenName,
  givenReader,
  parentOf,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { identifierName } from "./ast"
import { ruleText } from "./rules"
import { lookupName, scopesOf } from "./scopes"

/** What the names a condition reads were given by the `let`s of the body, each of them bound for good. */
export function givenBy(condition: Node | null): string[] {
  return condition === null ? [] : givenIn([condition], givenByLet)
}

const givenIn = givenReader({ namesIn, textOf: ruleText })

function* namesIn(part: Node): Generator<Node> {
  const unread = new Unread([part])
  for (const node of unread) {
    if (node.type === "identifier") yield node
    else unread.add(readBy(node))
  }
}

/** What `node` holds that may read a name of the body. */
function readBy(node: Node): readonly Node[] {
  switch (node.type) {
    case "scoped_identifier":
      return []
    // A macro's arguments are tokens: what follows a `.` there reads as a name does.
    case "token_tree":
      return []
    case "let_condition": {
      const value = node.childForFieldName("value")
      return value === null ? [] : [value]
    }
    default:
      return writtenChildren(node)
  }
}

function givenByLet(use: Node): GivenName | null {
  const name = identifierName(use)
  const found = lookupName(scopesOf(use.tree), use, name)
  if (found.where !== "local" || found.binding.kind !== "let") return null
  const { takenBy } = found.binding
  const value = takenBy?.childForFieldName("value") ?? found.binding.value
  if (value === null || WALKED_APART.has(value.type) || holdsBlock(value)) return null
  const pattern = takenBy?.childForFieldName("pattern") ?? null
  if (pattern !== null) return { name: ruleText(pattern), value }
  const reassignable = parentOf(value)?.children.some(
    (child) => child?.type === "mutable_specifier",
  )
  return reassignable === true ? null : { name, value }
}

function holdsBlock(value: Node): boolean {
  return value.type === "closure_expression" && value.childForFieldName("body")?.type === "block"
}

// What these hold is read for rules where it is written.
const WALKED_APART: ReadonlySet<string> = new Set([
  "async_block",
  "block",
  "if_expression",
  "loop_expression",
  "match_expression",
  "unsafe_block",
])
