import {
  type GivenName,
  givenIn,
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
  return condition === null ? [] : givenIn([condition], letsReadIn, ruleText)
}

// A rule's text is cut at 120 characters, which hold no more names than that.
const MOST_NAMES_READ = 120

function letsReadIn(part: Node): GivenName[] {
  const found: GivenName[] = []
  let read = 0
  const unread = new Unread([part])
  for (const node of unread) {
    // A macro's arguments are tokens: what follows a `.` there reads as a name does.
    if (node.type === "token_tree") continue
    if (node.type !== "identifier") {
      unread.add(writtenChildren(node))
      continue
    }
    if (++read > MOST_NAMES_READ) break
    const given = givenByLet(node)
    if (given !== null) found.push(given)
  }
  return found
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
