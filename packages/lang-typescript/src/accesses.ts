import { isBuiltin } from "node:module"
import { isQnameSegment, readStaticString } from "@aburi/core"
import {
  childBelow,
  childrenBelow,
  nearestAbove,
  parentOf,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import { type AccessCandidate, COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { firstNonCommentChild } from "./ast-helpers"
import { isCalledOrConstructed, memberName, outermostOf, wrappedExpression } from "./callee"
import { memberSegmentOf } from "./member-path"
import { requireSpecifier } from "./module-loads"
import { bindingOf, importBinding } from "./name-binding"
import { collectPatternBindings } from "./pattern-bindings"

/**
 * The members `node`, read as the end of a chain, reads or writes without calling them off a global
 * object, a module of the runtime's or `import.meta`: `process.env.PORT`, once for the whole chain.
 * Of a pattern taking several, `bound` asks for the ones that name is given.
 */
export function accessesAt(node: Node, bound?: string): readonly AccessCandidate[] {
  if (!isMemberRead(node) && !isTakenApart(node)) return NONE
  const whole = outermostOf(node)
  const user = parentOf(whole)
  if (user === null || !endsAccess(whole, user)) return NONE
  const chain = chainOf(node)
  if (chain === null) return NONE
  const head = platformHead(chain.head)
  if (head === null) return NONE
  const line = node.startPosition.row + 1
  const spelled = (members: readonly string[]) => [...chain.segments, ...members].join(".")
  if (isWritten(whole, user)) return [{ target: spelled([]), line, access: "write", ...head }]
  const pattern = patternTaking(whole, user)
  const targets =
    pattern === null
      ? [spelled([])]
      : takenBy(pattern)
          .filter(({ names }) => bound === undefined || names.includes(bound))
          .map(({ members }) => spelled(members))
  return [...new Set(targets)].map((target) => ({ target, line, access: "read", ...head }))
}

/** Every access under `root`, itself included, for what a walk of the body leaves out. */
export function accessesUnder(root: Node, bound?: string): AccessCandidate[] {
  const found: AccessCandidate[] = []
  const unread = new Unread([root])
  for (const node of unread) {
    found.push(...accessesAt(node, bound))
    unread.add(childrenBelow(node))
  }
  return found
}

const NONE: readonly AccessCandidate[] = []

function isMemberRead(node: Node): boolean {
  return node.type === "member_expression" || node.type === "subscript_expression"
}

// A name alone reads no member, except where a pattern takes some of what it holds.
function isTakenApart(node: Node): boolean {
  if (node.type !== "identifier") return false
  const whole = outermostOf(node)
  const user = parentOf(whole)
  return user !== null && patternTaking(whole, user) !== null
}

// Where the chain goes on it is the longer one's to read, up to a member that is called, which is
// a call's callee and no access: `process.env.HOST.trim()` reads `process.env.HOST`.
function endsAccess(whole: Node, user: Node): boolean {
  if (NO_VALUE_USERS.has(user.type) || isCalledOrConstructed(whole)) return false
  const goesOn = isMemberRead(user) && childBelow(user, "object")?.id === whole.id
  return !goesOn || isCalledOrConstructed(outermostOf(user))
}

/** The parents under which a dotted name is a type's or a JSX element's. */
const NO_VALUE_USERS: ReadonlySet<string> = new Set([
  "type_query",
  "jsx_opening_element",
  "jsx_closing_element",
  "jsx_self_closing_element",
])

interface Chain {
  readonly head: Node
  readonly segments: readonly string[]
}

function chainOf(node: Node): Chain | null {
  const members: string[] = []
  for (let at: Node | null = node; at !== null; ) {
    if (at.type === "identifier" || at.type === "meta_property") {
      return { head: at, segments: [at.text, ...members.reverse()] }
    }
    if (isMemberRead(at)) {
      members.push(memberSegmentOf(at) ?? COMPUTED_TARGET_SEGMENT)
      at = childBelow(at, "object")
    } else at = WRAPPERS.has(at.type) ? wrappedExpression(at) : null
  }
  return null
}

const WRAPPERS: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "non_null_expression",
  "as_expression",
  "satisfies_expression",
  "type_assertion",
])

/** What binds the head of a chain that leads to the platform, and `null` for any other head. */
function platformHead(head: Node): Pick<AccessCandidate, "unboundHead"> | null {
  if (head.type === "meta_property") return head.text === "import.meta" ? {} : null
  const binding = bindingOf(head, head.text)
  if (binding === null) return { unboundHead: true }
  const module = importBinding(head)?.module ?? requiredModuleOf(binding.declarations)
  return module !== null && isBuiltin(module) ? {} : null
}

function requiredModuleOf([declaration, ...others]: readonly Node[]): string | null {
  if (declaration?.type !== "variable_declarator" || others.length > 0) return null
  const value = declaration.childForFieldName("value")
  const specifier = value === null ? null : requireSpecifier(value)
  return specifier === null ? null : readStaticString(specifier)
}

function isWritten(whole: Node, user: Node): boolean {
  switch (user.type) {
    case "update_expression":
      return true
    case "unary_expression":
      return user.childForFieldName("operator")?.type === "delete"
    case "arguments":
      return (
        firstNonCommentChild(user)?.id === whole.id &&
        parentOf(user)?.childForFieldName("function")?.text === "Object.assign"
      )
    default:
      return isAssigned(whole, user)
  }
}

/** What assigns its `left`, or each target of the pattern there: a loop's head does on every turn. */
const ASSIGNERS: ReadonlySet<string> = new Set([
  "assignment_expression",
  "augmented_assignment_expression",
  "for_in_statement",
])

function isAssigned(whole: Node, user: Node): boolean {
  const target = holdsTarget(user, whole) ? outermostPatternAround(whole) : whole
  const assigner = target === null ? null : parentOf(target)
  if (target === null || assigner === null || !ASSIGNERS.has(assigner.type)) return false
  return assigner.childForFieldName("left")?.id === target.id
}

const outermostPatternAround = nearestAbove((node) => {
  const parent = parentOf(node)
  return parent === null || !holdsTarget(parent, node)
})

// The grammar also reads a pattern as the literal it is spelled like.
function holdsTarget(node: Node, part: Node): boolean {
  switch (node.type) {
    case "array":
    case "array_pattern":
    case "object":
    case "object_pattern":
    case "parenthesized_expression":
    case "rest_pattern":
    case "spread_element":
      return true
    case "pair":
    case "pair_pattern":
      return node.childForFieldName("value")?.id === part.id
    case "assignment_pattern":
      return node.childForFieldName("left")?.id === part.id
    default:
      return false
  }
}

/** The object pattern that takes `whole` apart. */
function patternTaking(whole: Node, user: Node): Node | null {
  const sides = PATTERN_SIDES.get(user.type)
  if (sides === undefined || user.childForFieldName(sides.value)?.id !== whole.id) return null
  const target = user.childForFieldName(sides.target)
  return target?.type === "object_pattern" ? target : null
}

const PATTERN_SIDES: ReadonlyMap<string, { target: string; value: string }> = new Map([
  ["variable_declarator", { target: "name", value: "value" }],
  ["assignment_expression", { target: "left", value: "right" }],
])

interface Taken {
  /** The members leading to what is taken, none for the value whole, as a rest takes it. */
  readonly members: readonly string[]
  readonly names: readonly string[]
}

function takenBy(pattern: Node): Taken[] {
  const taken: Taken[] = []
  const unread = new Unread(entriesOf(pattern, []))
  for (const { entry, members } of unread) {
    const key = keyOf(entry)
    if (key === null) {
      taken.push({ members, names: namesBoundBy(entry) })
      continue
    }
    const path = [...members, key]
    const nested = nestedPatternOf(entry)
    if (nested === null) taken.push({ members: path, names: namesBoundBy(entry) })
    else unread.add(entriesOf(nested, path))
  }
  return taken
}

interface PatternEntry {
  readonly entry: Node
  readonly members: readonly string[]
}

const entriesOf = (pattern: Node, members: readonly string[]): PatternEntry[] =>
  writtenChildren(pattern).map((entry) => ({ entry, members }))

const namesBoundBy = (entry: Node): string[] =>
  collectPatternBindings(entry, "skip").map((binding) => binding.text)

/** The member an entry of an object pattern takes, and `null` for the rest of them. */
function keyOf(entry: Node): string | null {
  switch (entry.type) {
    case "shorthand_property_identifier_pattern":
      return segmentNamed(entry.text)
    case "object_assignment_pattern":
      return segmentNamed(entry.childForFieldName("left")?.text ?? null)
    case "pair_pattern":
      return segmentNamed(memberName(entry.childForFieldName("key")))
    default:
      return null
  }
}

const segmentNamed = (name: string | null): string =>
  name !== null && isQnameSegment(name) ? name : COMPUTED_TARGET_SEGMENT

function nestedPatternOf(entry: Node): Node | null {
  const value = entry.childForFieldName("value")
  const held = value?.type === "assignment_pattern" ? value.childForFieldName("left") : value
  return held?.type === "object_pattern" ? held : null
}
