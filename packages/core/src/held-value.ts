import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { propertyKeyName } from "./property-key"
import {
  declaratorValue,
  moduleRoot,
  type SyntaxNode,
  topLevelDeclarations,
  unwrapValue,
  writtenChildren,
} from "./syntax-node"
import { memberKey } from "./value-text"

/**
 * A value, and the members read off it, outermost last: `GET` in `const { GET } = handlers()` is
 * the member `GET` of what the call returns.
 */
export interface HeldValue {
  readonly value: SyntaxNode
  readonly members: readonly string[]
}

/** What `declaration` binds `name` to, in a pattern or on its own; null where it does not bind it. */
export function boundValue(declaration: SyntaxNode, name: string): HeldValue | null {
  const declared = declaratorValue(declaration, name)
  if (declared !== null) return { value: declared, members: [] }
  for (const declarator of writtenChildren(declaration)) {
    if (declarator.type !== "variable_declarator") continue
    const pattern = declarator.childForFieldName("name")
    const value = declarator.childForFieldName("value")
    const members = pattern === null ? null : membersTo(pattern, name)
    if (value !== null && members !== null) return { value: unwrapValue(value), members }
  }
  return null
}

const MEMBERS: ReadonlySet<string> = new Set(["member_expression", "subscript_expression"])

const NAMES: ReadonlySet<string> = new Set(["identifier", "shorthand_property_identifier"])

/**
 * What a value is once the names the module's top level binds are read as what they hold, and a
 * member of an object the module writes as the member's value.
 */
export function followed(held: HeldValue): HeldValue {
  const names = new Set<string>()
  let value = unwrapValue(held.value)
  let members = held.members
  for (;;) {
    const next = heldBy(value, members, names)
    if (next === null) return { value, members }
    value = unwrapValue(next.value)
    members = next.members
  }
}

function heldBy(
  value: SyntaxNode,
  members: readonly string[],
  names: Set<string>,
): HeldValue | null {
  if (MEMBERS.has(value.type)) {
    const object = value.childForFieldName("object")
    return object === null ? null : { value: object, members: [memberKey(value), ...members] }
  }
  if (NAMES.has(value.type)) {
    if (names.has(value.text)) return null
    names.add(value.text)
    const bound = topLevelBinding(moduleRoot(value), value.text)
    return bound && { value: bound.value, members: [...bound.members, ...members] }
  }
  const [member, ...deeper] = members
  if (value.type !== "object" || member === undefined) return null
  const written = memberOf(value, member)
  return written && { value: written, members: deeper }
}

function topLevelBinding(program: SyntaxNode, name: string): HeldValue | null {
  for (const declaration of topLevelDeclarations(program)) {
    const bound = boundValue(declaration, name)
    if (bound !== null) return bound
  }
  return null
}

/** The value of an object's member; null where a spread or a computed key after it may replace it. */
function memberOf(object: SyntaxNode, member: string): SyntaxNode | null {
  let found: SyntaxNode | null = null
  for (const written of writtenChildren(object)) {
    if (written.type === "shorthand_property_identifier") {
      if (written.text === member) found = written
      continue
    }
    const key = written.childForFieldName(written.type === "pair" ? "key" : "name")
    const name = key === null ? null : propertyKeyName(key)
    if (name === null) found = null
    else if (name === member) found = written.childForFieldName("value") ?? written
  }
  return found
}

/** The members a pattern reads to bind `name`, a rest's being those of what it takes the rest of. */
function membersTo(pattern: SyntaxNode, name: string): string[] | null {
  const unread: { readonly node: SyntaxNode; readonly members: string[] }[] = [
    { node: pattern, members: [] },
  ]
  for (let next = unread.pop(); next !== undefined; next = unread.pop()) {
    const { node, members } = next
    if (node.type === "identifier" && node.text === name) return members
    if (node.type === "shorthand_property_identifier_pattern" && node.text === name) {
      return [...members, name]
    }
    for (const { node: child, member } of patternsIn(node)) {
      unread.push({ node: child, members: member === null ? members : [...members, member] })
    }
  }
  return null
}

interface PatternPart {
  readonly node: SyntaxNode
  readonly member: string | null
}

function patternsIn(pattern: SyntaxNode): PatternPart[] {
  switch (pattern.type) {
    case "object_pattern":
    case "rest_pattern":
      return writtenChildren(pattern).map((node) => ({ node, member: null }))
    case "array_pattern":
      return elementsOf(pattern)
    case "pair_pattern": {
      const key = pattern.childForFieldName("key")
      const member = (key === null ? null : propertyKeyName(key)) ?? COMPUTED_TARGET_SEGMENT
      return partOf(pattern.childForFieldName("value"), member)
    }
    case "assignment_pattern":
    case "object_assignment_pattern":
      return partOf(pattern.childForFieldName("left"), null)
    default:
      return []
  }
}

/** By position, the holes counted, which only the commas show. */
function elementsOf(pattern: SyntaxNode): PatternPart[] {
  const elements: PatternPart[] = []
  let index = 0
  for (const child of pattern.children) {
    if (child?.type === ",") index++
    else if (child !== null && !["[", "]", "comment"].includes(child.type)) {
      elements.push({ node: child, member: child.type === "rest_pattern" ? null : `${index}` })
    }
  }
  return elements
}

function partOf(node: SyntaxNode | null, member: string | null): PatternPart[] {
  return node === null ? [] : [{ node, member }]
}
