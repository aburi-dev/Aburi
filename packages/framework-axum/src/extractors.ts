import {
  canonicalText,
  implTraitName,
  implTypeName,
  namedTypeOf,
  nameIn,
  ownerOf,
} from "@aburi/rust-support"
import {
  type Ahead,
  line,
  NOTHING_AHEAD,
  oncePerNode,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

/** What reads a type off a request's head, and what reads one off the whole of it, body included. */
const FROM_PARTS = "from_request_parts"
const FROM_REQUEST = "from_request"

const EXTRACTED_BY: ReadonlyMap<string, string> = new Map([
  ["FromRequestParts", FROM_PARTS],
  ["OptionalFromRequestParts", FROM_PARTS],
  ["FromRequest", FROM_REQUEST],
  ["OptionalFromRequest", FROM_REQUEST],
])

/** The trait a method reads its type off a request for; null for any other method. */
export function extractorTraitOf(definition: Node): string | null {
  const owner = ownerOf(definition)
  const trait = owner === null ? null : traitOf(owner)
  return trait !== null && EXTRACTED_BY.get(trait) === nameIn(definition) ? trait : null
}

function traitOf(impl: Node): string | null {
  if (impl.type !== "impl_item") return null
  return implTraitName(impl, [])?.split(".").at(-1) ?? null
}

/** Whether a type is read off a request, as an `impl` of this file says. */
export function isExtractedHere(type: string, at: Node): boolean {
  return extractedIn(at.tree.rootNode).has(type)
}

/** By type, the method each `impl` of a file reads it off a request by. */
const extractedIn = oncePerNode((root) => {
  const methods = new Map<string, string>()
  for (const node of walkDescendants(root)) {
    const method = node.type === "impl_item" ? EXTRACTED_BY.get(traitOf(node) ?? "") : undefined
    const type = method === undefined ? null : implTypeName(node)
    if (method !== undefined && type !== null) methods.set(type, method)
  }
  return methods
})

/**
 * What reads a type off a request: by the type, and by the method of the workspace that does. Only
 * the last argument of a handler `mayTakeBody`, as one that is given another type to read does.
 */
export function aheadByType(type: Node, mayTakeBody: boolean): Ahead {
  const read = readType(type)
  if (read === null) return NOTHING_AHEAD
  const names = [canonicalText(type)]
  const receiverType = namedTypeOf(read)
  if (receiverType === null) return { names, calls: [] }
  const guessed = mayTakeBody && read.type === "generic_type" ? FROM_REQUEST : FROM_PARTS
  const method = extractedIn(type.tree.rootNode).get(receiverType) ?? guessed
  return {
    names,
    calls: [{ target: `${receiverType}.${method}`, receiverType, line: line(type) }],
  }
}

/** The type whose extractor reads `T`, `Option<T>` or `Result<T, E>`. */
export function readType(type: Node): Node | null {
  if (type.type !== "generic_type") return type
  if (!READS_THE_TYPE_IT_HOLDS.has(type.childForFieldName("type")?.text ?? "")) return type
  const listed = type.childForFieldName("type_arguments")
  return (listed === null ? [] : writtenChildren(listed))[0] ?? null
}

const READS_THE_TYPE_IT_HOLDS: ReadonlySet<string> = new Set(["Option", "Result"])
