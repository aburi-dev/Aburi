import { compareCodeUnit } from "@aburi/core"
import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { identifierName } from "./ast"
import { pathSegments } from "./types"

/** One arm of a `match` as its rules read it. */
export interface ArmReading {
  readonly arm: Node
  /** The pattern, its guard aside; null for `_`. */
  readonly pattern: Node | null
  readonly guard: Node | null
  /**
   * The variants the pattern names, as written (`Shape::Circle`, `Self::Unit`, `Some`): one, or
   * each of an or-pattern's. Null where any alternative names none.
   */
  readonly variants: readonly (readonly string[])[] | null
  /** `_`, or a name that binds whatever the scrutinee holds. */
  readonly catchAll: boolean
}

export function armsOf(match: Node): ArmReading[] {
  const block = match.childForFieldName("body")
  return (block === null ? [] : writtenChildren(block))
    .filter((arm) => arm.type === "match_arm")
    .map(readArm)
}

function readArm(arm: Node): ArmReading {
  const written = arm.childForFieldName("pattern")
  const guard = written?.childForFieldName("condition") ?? null
  const [pattern] =
    written === null ? [] : writtenChildren(written).filter((child) => child.id !== guard?.id)
  return {
    arm,
    pattern: pattern ?? null,
    guard,
    variants: pattern === undefined ? null : variantsOf(pattern),
    catchAll: pattern === undefined || isBinding(pattern),
  }
}

// `x` and `x @ _` match whatever they are given; `None` names a variant, by the naming every crate follows.
function isBinding(pattern: Node): boolean {
  let at = pattern
  while (at.type === "captured_pattern") {
    const [, inner] = writtenChildren(at)
    if (inner === undefined) return true
    at = inner
  }
  return at.type === "identifier" && !/^\p{Lu}/u.test(identifierName(at))
}

/** The variants a pattern names: a path, a tuple variant's or a struct variant's, or each alternative's. */
function variantsOf(pattern: Node): string[][] | null {
  const variants: string[][] = []
  const unread = new Unread([pattern])
  for (const at of unread) {
    if (at.type === "or_pattern") {
      unread.add(writtenChildren(at))
      continue
    }
    const variant = variantOf(at)
    if (variant === null) return null
    variants.push(variant)
  }
  return variants
}

function variantOf(pattern: Node): string[] | null {
  switch (pattern.type) {
    case "scoped_identifier":
      return pathSegments(pattern)
    case "identifier":
      return /^\p{Lu}/u.test(identifierName(pattern)) ? [identifierName(pattern)] : null
    case "tuple_struct_pattern":
    case "struct_pattern":
      return pathSegments(pattern.childForFieldName("type"))
    default:
      return null
  }
}

/**
 * Whether the arms may run in any order: each names its own variant, with no guard and no arm that
 * catches all, so no arm's position decides which arm runs. A variant is told by its own name, as
 * the one type a match reads lets `Self::Circle`, `Shape::Circle` and a `Circle` a glob `use`
 * brings in name only one variant.
 */
export function isUnordered(arms: readonly ArmReading[]): boolean {
  if (arms.length < 2) return false
  const seen = new Set<string>()
  for (const arm of arms) {
    if (arm.variants === null || arm.guard !== null || arm.catchAll) return false
    for (const variant of arm.variants) {
      const key = variantKey(variant)
      if (seen.has(key)) return false
      seen.add(key)
    }
  }
  return true
}

function variantKey(variant: readonly string[]): string {
  return variant.at(-1) ?? ""
}

/** The arms in variant order, each by the first of its variants, for a match whose arms may run in any order. */
export function inVariantOrder(arms: readonly ArmReading[]): ArmReading[] {
  const keyOf = (arm: ArmReading): string =>
    (arm.variants ?? []).map(variantKey).sort(compareCodeUnit)[0] ?? ""
  return [...arms].sort((a, b) => compareCodeUnit(keyOf(a), keyOf(b)))
}

/** The variants of the prelude's own sum types, which a match names without their type. */
const PRELUDE_VARIANTS: ReadonlyMap<string, readonly string[]> = new Map([
  ["Option", ["None", "Some"]],
  ["Result", ["Err", "Ok"]],
])

/**
 * Whether the arms, none guarded and none catching all, together name every variant of one sum
 * type: an enum `variantsOf` knows by name (the arms writing `Enum::Variant` or `Self::Variant`),
 * or the prelude's `Option` or `Result` (the arms writing `Some` and `None`, `Ok` and `Err`).
 */
export function coversEveryVariant(
  arms: readonly ArmReading[],
  variantsOf: (enumName: string) => readonly string[] | null,
  self: string | null,
): boolean {
  if (arms.length === 0) return false
  const owners = new Set<string>()
  const named = new Set<string>()
  for (const arm of arms) {
    if (arm.guard !== null || arm.catchAll || arm.variants === null) return false
    for (const [owner, variant, ...rest] of arm.variants) {
      if (owner === undefined || rest.length > 0) return false
      if (variant === undefined) {
        const prelude = [...PRELUDE_VARIANTS].find(([, variants]) => variants.includes(owner))
        if (prelude === undefined) return false
        owners.add(prelude[0])
        named.add(owner)
      } else {
        owners.add(owner === "Self" && self !== null ? self : owner)
        named.add(variant)
      }
    }
  }
  const [only, ...more] = owners
  if (only === undefined || more.length > 0) return false
  const variants = PRELUDE_VARIANTS.get(only) ?? variantsOf(only)
  return variants !== null && variants.length > 0 && variants.every((name) => named.has(name))
}
