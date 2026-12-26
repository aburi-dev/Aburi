import { type Descent, descend, resultOf } from "@aburi/core"
import { nearestAbove, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { identifierName, nameIn } from "./ast"

/** The types the prelude names, which no crate of the workspace declares. */
export const PRELUDE_TYPES: ReadonlySet<string> = new Set([
  "Box",
  "Option",
  "Result",
  "String",
  "Vec",
])

/** The functions and the variants the prelude names, which a call reaches without a `use`. */
export const PRELUDE_VALUES: ReadonlySet<string> = new Set([
  "Some",
  "None",
  "Ok",
  "Err",
  "drop",
  "Box",
  "Vec",
  "String",
  "Option",
  "Result",
  "Default",
  "From",
  "Into",
  "Iterator",
  "ToString",
  "ToOwned",
  "Clone",
])

// What a value of these is used as through `Deref`: the type it holds.
const HOLDERS: ReadonlySet<string> = new Set(["Box", "Rc", "Arc", "Pin", "Cow", "Lazy", "LazyLock"])

// What `?`, `unwrap` and `expect` give back from these: the type they hold first.
const FALLIBLE: ReadonlySet<string> = new Set(["Result", "Option"])

export interface TypeReading {
  /** The names the declarations around the type declare as type parameters. */
  readonly typeParameters: ReadonlySet<string>
  /** The type `Self` names where the type is written: an `impl`'s, or none outside one. */
  readonly self: string | null
}

export const NO_TYPE_CONTEXT: TypeReading = { typeParameters: new Set(), self: null }

/**
 * The named type a value of this type is used as: through a reference, a pointer, `dyn` and
 * `impl`, and the smart pointers that deref to what they hold, type arguments aside. `a::B` reads
 * `a.B`; a path from `crate`, `self` or `super`, a primitive, a prelude type, a type parameter and
 * any other type read null.
 */
export function namedTypeOf(
  written: Node | null,
  context: TypeReading = NO_TYPE_CONTEXT,
): string | null {
  const name = descend(typeNameOf(written, context, HOLDERS))
  return name === null || PRELUDE_TYPES.has(name) ? null : name
}

/** As `namedTypeOf`, also through the `Result` or `Option` that `?` and `unwrap` read through. */
export function fallibleTypeOf(
  written: Node | null,
  context: TypeReading = NO_TYPE_CONTEXT,
): string | null {
  const name = descend(typeNameOf(written, context, HOLDERS_AND_FALLIBLE))
  return name === null || PRELUDE_TYPES.has(name) ? null : name
}

const HOLDERS_AND_FALLIBLE: ReadonlySet<string> = new Set([...HOLDERS, ...FALLIBLE])

function* typeNameOf(
  written: Node | null,
  context: TypeReading,
  through: ReadonlySet<string>,
): Descent<string | null> {
  let node = written
  while (node !== null) {
    switch (node.type) {
      case "reference_type":
      case "pointer_type":
        node = node.childForFieldName("type")
        continue
      case "dynamic_type":
      case "abstract_type":
        node = node.childForFieldName("trait")
        continue
      case "bounded_type":
        node = writtenChildren(node)[0] ?? null
        continue
      case "generic_type": {
        const base = node.childForFieldName("type")
        const name = base === null ? null : yield* resultOf(typeNameOf(base, context, through))
        if (name !== null && through.has(name)) {
          node = firstTypeArgument(node)
          continue
        }
        return name
      }
      case "type_identifier": {
        const name = identifierName(node)
        if (name === "Self") return context.self
        return context.typeParameters.has(name) ? null : name
      }
      case "scoped_type_identifier":
        return scopedTypeName(node)
      default:
        return null
    }
  }
  return null
}

function firstTypeArgument(generic: Node): Node | null {
  const args = generic.childForFieldName("type_arguments")
  const [first] =
    args === null ? [] : writtenChildren(args).filter((arg) => arg.type !== "lifetime")
  return first ?? null
}

// `a::B` as `a.B`: the module a `use` or a `mod` binds, then the type. A path rooted at the crate,
// the module or its parent names no binding of the file.
function scopedTypeName(node: Node): string | null {
  const segments = pathSegments(node)
  if (segments === null) return null
  const [head] = segments
  if (head === undefined || ROOT_SEGMENTS.has(head)) return null
  return segments.join(".")
}

export const ROOT_SEGMENTS: ReadonlySet<string> = new Set(["crate", "self", "super"])

/** Where a path from `self` or `super` leads: to what the file declares, or out of the file. */
export interface PlacedPath {
  readonly inFile: boolean
  /**
   * In the file, the segments of the qualified name the file declares it under: `self::f` in
   * `mod a` is `a`, `f`, and `super::f` in `mod a { mod b }` too. Out of it, the path as the
   * file's own module writes it: `super::super::x` in `mod a` is `super`, `x`.
   */
  readonly segments: readonly string[]
}

/** Where a path written inside the inline modules `modules`, outermost first, leads. */
export function placedPath(path: readonly string[], modules: readonly string[]): PlacedPath {
  const [head, ...rest] = path
  if (head === "self") return { inFile: true, segments: [...modules, ...rest] }
  if (head !== "super") return { inFile: false, segments: [...path] }
  let depth = modules.length
  let at = 0
  while (path[at] === "super" && depth > 0) {
    at++
    depth--
  }
  if (path[at] === "super") return { inFile: false, segments: path.slice(at) }
  return { inFile: true, segments: [...modules.slice(0, depth), ...path.slice(at)] }
}

/** How a path written from the crates' root, `::serde::de`, spells its first segment: `::serde`. */
export const CRATES_ROOT = "::"

/** The crate a first segment `::serde` names, `serde`; any other segment as it is. */
export function withoutCratesRoot(segment: string): string {
  return segment.startsWith(CRATES_ROOT) ? segment.slice(CRATES_ROOT.length) : segment
}

/**
 * The segments a path writes, `a::b::C` as `a`, `b` and `C`, and `::a::b` as `::a` and `b`; null
 * where a segment is no name. Type arguments between segments are read through: `Vec::<u8>::new`
 * is `Vec` and `new`.
 */
export function pathSegments(node: Node | null): string[] | null {
  const after: string[] = []
  let at = node
  while (at?.type === "scoped_identifier" || at?.type === "scoped_type_identifier") {
    const path: Node | null = at.childForFieldName("path")
    const name = at.childForFieldName("name")
    if (name === null) return null
    // Only a path written from the crates' root leaves out what comes before its `::`.
    if (path === null) return [`${CRATES_ROOT}${identifierName(name)}`, ...after.reverse()]
    after.push(identifierName(name))
    at = path.type === "generic_type" ? path.childForFieldName("type") : path
  }
  return at !== null && NAME_TYPES.has(at.type) ? [identifierName(at), ...after.reverse()] : null
}

const NAME_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "crate",
  "self",
  "super",
  "primitive_type",
])

/** The names a type parameter list declares, lifetimes and constants aside: `<'a, T: Clone, U>` declares `T` and `U`. */
export function typeParameterNames(list: Node | null): string[] {
  if (list === null) return []
  return writtenChildren(list).flatMap((parameter) => {
    if (parameter.type === "type_identifier") return [identifierName(parameter)]
    if (parameter.type !== "type_parameter" && parameter.type !== "constrained_type_parameter") {
      return []
    }
    const name = parameter.childForFieldName("name") ?? parameter.childForFieldName("left")
    return name?.type === "type_identifier" ? [identifierName(name)] : []
  })
}

/**
 * The type an `impl` is for, type arguments and references aside: `impl<T> Shape<T>` is for
 * `Shape`, and `impl super::Shape` for `Shape`. Null for a type parameter of the `impl`'s own, as
 * `impl<T: Debug> Describe for T` is for every type.
 */
export function implTypeName(impl: Node): string | null {
  const type = impl.childForFieldName("type")
  const rooted = rootedPathOf(type)
  if (rooted !== null) return rooted.at(-1) ?? null
  const typeParameters = new Set(typeParameterNames(impl.childForFieldName("type_parameters")))
  return descend(typeNameOf(type, { typeParameters, self: null }, NO_HOLDERS))
}

/**
 * The qualified name of the type an `impl` written in the inline modules `modules` is for, from
 * the file's own module: `impl Shape` in `mod a` is `a.Shape`, and a path from `crate`, `self` or
 * `super` is read as `nameFromFile` reads it.
 */
export function implOwnerName(impl: Node, modules: readonly string[]): string | null {
  const rooted = rootedPathOf(impl.childForFieldName("type"))
  if (rooted !== null) return nameFromFile(rooted, modules)
  const type = implTypeName(impl)
  return type === null ? null : [...modules, type].join(".")
}

/**
 * The trait an `impl … for` implements, type arguments aside, as the `impl` names it, or for a
 * path from `crate`, `self` or `super`, as `nameFromFile` reads it; null for an inherent `impl`.
 */
export function implTraitName(impl: Node, modules: readonly string[]): string | null {
  const trait = impl.childForFieldName("trait")
  if (trait === null) return null
  const rooted = rootedPathOf(trait)
  return rooted === null
    ? descend(typeNameOf(trait, NO_TYPE_CONTEXT, NO_HOLDERS))
    : nameFromFile(rooted, modules)
}

/** As `implOwnerName`, for the trait an `impl … for` implements. */
export function implTraitOwnerName(impl: Node, modules: readonly string[]): string | null {
  const trait = impl.childForFieldName("trait")
  if (trait === null) return null
  if (rootedPathOf(trait) !== null) return implTraitName(impl, modules)
  const name = descend(typeNameOf(trait, NO_TYPE_CONTEXT, NO_HOLDERS))
  return name === null ? null : [...modules, name].join(".")
}

/**
 * The name a path from `crate`, `self` or `super`, written in the inline modules `modules`, reads
 * as from the file's own module: placed in the file where it stays there (`super::Shape` in
 * `mod a` is `Shape`), and otherwise what it writes past its root (`crate::models::User` is
 * `models.User`).
 */
function nameFromFile(path: readonly string[], modules: readonly string[]): string | null {
  const placed = placedPath(path, modules)
  if (placed.inFile) return placed.segments.join(".")
  const past = placed.segments.findIndex((segment) => !ROOT_SEGMENTS.has(segment))
  return past < 0 ? null : placed.segments.slice(past).join(".")
}

// The path a type writes from `crate`, `self` or `super`, type arguments aside; null for any other.
function rootedPathOf(written: Node | null): string[] | null {
  const type = written?.type === "generic_type" ? written.childForFieldName("type") : written
  if (type?.type !== "scoped_type_identifier") return null
  const segments = pathSegments(type)
  const [head] = segments ?? []
  return head !== undefined && ROOT_SEGMENTS.has(head) ? segments : null
}

const NO_HOLDERS: ReadonlySet<string> = new Set()

/** The supertraits a trait's bounds name: `trait A: B + C<T>` names `B` and `C`. */
export function boundTraitNames(bounds: Node | null, context: TypeReading): string[] {
  if (bounds === null) return []
  const names = writtenChildren(bounds).flatMap((bound) => {
    const name = descend(typeNameOf(bound, context, NO_HOLDERS))
    return name === null ? [] : [name]
  })
  return [...new Set(names)]
}

/** The type parameters an item declares, with those of the `impl` or the trait it is written in. */
export function typeParametersAround(item: Node): Set<string> {
  const names = new Set<string>()
  for (let at: Node | null = item; at !== null; at = parameterizedAbove(at)) {
    for (const name of typeParameterNames(at.childForFieldName("type_parameters"))) names.add(name)
  }
  return names
}

const parameterizedAbove = nearestAbove(
  (node) => node.childForFieldName("type_parameters") !== null,
)

/** The `impl` or the trait an item is written directly in. */
export function ownerOf(item: Node): Node | null {
  const list = item.parent
  if (list?.type !== "declaration_list") return null
  const owner = list.parent
  return owner !== null && OWNERS.has(owner.type) ? owner : null
}

/** The type `Self` names in an item: its `impl`'s type, or its trait. */
export function selfTypeOf(item: Node): string | null {
  const owner = OWNERS.has(item.type) ? item : ownerAbove(item)
  if (owner === null) return null
  return owner.type === "impl_item" ? implTypeName(owner) : (nameIn(owner) ?? null)
}

const OWNERS: ReadonlySet<string> = new Set(["impl_item", "trait_item"])
const ownerAbove = nearestAbove((node) => OWNERS.has(node.type))

export function typeContextOf(item: Node): TypeReading {
  return { typeParameters: typeParametersAround(item), self: selfTypeOf(item) }
}
