import { propertyKeyName, type SyntaxNode, unwrapValue, writtenChildren } from "@aburi/core"
import { bindingsIn } from "./bindings"

/** What the top-level variables of a module are initialised with, by name. */
export type ModuleValues = ReadonlyMap<string, SyntaxNode>

export function moduleValuesOf(program: SyntaxNode): ModuleValues {
  const values = new Map<string, SyntaxNode>()
  for (const { name, value } of bindingsIn(program)) {
    if (value !== null && !values.has(name)) values.set(name, value)
  }
  return values
}

export interface FollowedValue {
  readonly value: SyntaxNode
  /** The names followed to reach it, which a binding that refers back to one does not follow again. */
  readonly following: ReadonlySet<string>
}

/**
 * What a value is, followed through the names the module binds; null for a name that leads out of
 * the module or back to itself.
 */
export function followedValue(
  written: SyntaxNode,
  values: ModuleValues,
  following: ReadonlySet<string> = new Set(),
): FollowedValue | null {
  const through = new Set(following)
  let value = unwrapValue(written)
  while (value.type === "identifier" || value.type === "shorthand_property_identifier") {
    const bound = through.has(value.text) ? undefined : values.get(value.text)
    if (bound === undefined) return null
    through.add(value.text)
    value = unwrapValue(bound)
  }
  return { value, following: through }
}

export type ObjectPart =
  | {
      readonly kind: "entry"
      /** Null where it is computed. */
      readonly key: string | null
      /** What the key holds: the shorthand's own name, or the method. */
      readonly value: SyntaxNode
      readonly following: ReadonlySet<string>
    }
  | {
      readonly kind: "spread"
      readonly written: SyntaxNode
      /** Whether the module writes the object spread, whose own parts follow. */
      readonly isFollowed: boolean
    }

/** The entries of an object literal, those of an object of the module's that it spreads among them. */
export function* objectParts(
  object: SyntaxNode,
  values: ModuleValues,
  following: ReadonlySet<string> = new Set(),
): Generator<ObjectPart> {
  for (const member of writtenChildren(object)) {
    switch (member.type) {
      case "pair": {
        const value = member.childForFieldName("value")
        if (value === null) break
        yield { kind: "entry", key: keyOf(member.childForFieldName("key")), value, following }
        break
      }
      case "method_definition": {
        const key = keyOf(member.childForFieldName("name"))
        yield { kind: "entry", key, value: member, following }
        break
      }
      case "shorthand_property_identifier":
        yield { kind: "entry", key: member.text, value: member, following }
        break
      case "spread_element": {
        const [spread] = writtenChildren(member)
        const held = spread === undefined ? null : followedValue(spread, values, following)
        const isFollowed = held?.value.type === "object"
        yield { kind: "spread", written: member, isFollowed }
        if (isFollowed) yield* objectParts(held.value, values, held.following)
        break
      }
    }
  }
}

function keyOf(key: SyntaxNode | null): string | null {
  return key === null ? null : propertyKeyName(key)
}
