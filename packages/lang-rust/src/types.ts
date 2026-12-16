import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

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
  const name = typeNameOf(written, context, HOLDERS)
  return name === null || PRELUDE_TYPES.has(name) ? null : name
}

/** As `namedTypeOf`, also through the `Result` or `Option` that `?` and `unwrap` read through. */
export function fallibleTypeOf(
  written: Node | null,
  context: TypeReading = NO_TYPE_CONTEXT,
): string | null {
  const name = typeNameOf(written, context, HOLDERS_AND_FALLIBLE)
  return name === null || PRELUDE_TYPES.has(name) ? null : name
}

const HOLDERS_AND_FALLIBLE: ReadonlySet<string> = new Set([...HOLDERS, ...FALLIBLE])

function typeNameOf(
  written: Node | null,
  context: TypeReading,
  through: ReadonlySet<string>,
): string | null {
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
        const name = base === null ? null : typeNameOf(base, context, through)
        if (name !== null && through.has(name)) {
          node = firstTypeArgument(node)
          continue
        }
        return name
      }
      case "type_identifier": {
        const name = node.text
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

/**
 * The segments a path writes, `a::b::C` as `a`, `b` and `C`; null where a segment is no name, as
 * the type arguments `Vec::<u8>::new` writes between them are none.
 */
export function pathSegments(node: Node | null): string[] | null {
  if (node === null) return null
  switch (node.type) {
    case "identifier":
    case "type_identifier":
    case "field_identifier":
    case "crate":
    case "self":
    case "super":
    case "primitive_type":
      return [node.text]
    case "scoped_identifier":
    case "scoped_type_identifier": {
      const path = node.childForFieldName("path")
      const name = node.childForFieldName("name")
      if (name === null) return null
      if (path === null) return [name.text]
      const head = path.type === "generic_type" ? path.childForFieldName("type") : path
      const before = pathSegments(head)
      return before === null ? null : [...before, name.text]
    }
    default:
      return null
  }
}

/** The names a type parameter list declares, lifetimes and constants aside: `<'a, T: Clone, U>` declares `T` and `U`. */
export function typeParameterNames(list: Node | null): string[] {
  if (list === null) return []
  return writtenChildren(list).flatMap((parameter) => {
    if (parameter.type === "type_identifier") return [parameter.text]
    if (parameter.type !== "type_parameter" && parameter.type !== "constrained_type_parameter") {
      return []
    }
    const name = parameter.childForFieldName("name") ?? parameter.childForFieldName("left")
    return name?.type === "type_identifier" ? [name.text] : []
  })
}

/** The type an `impl` is for, type arguments and references aside: `impl<T> Shape<T>` is for `Shape`. */
export function implTypeName(impl: Node): string | null {
  const type = impl.childForFieldName("type")
  return typeNameOf(type, { typeParameters: new Set(), self: null }, NO_HOLDERS)
}

const NO_HOLDERS: ReadonlySet<string> = new Set()

/** The trait an `impl … for` implements, type arguments aside; null for an inherent `impl`. */
export function implTraitName(impl: Node): string | null {
  const trait = impl.childForFieldName("trait")
  return trait === null ? null : typeNameOf(trait, NO_TYPE_CONTEXT, NO_HOLDERS)
}

/** The supertraits a trait's bounds name: `trait A: B + C<T>` names `B` and `C`. */
export function boundTraitNames(bounds: Node | null, context: TypeReading): string[] {
  if (bounds === null) return []
  const names = writtenChildren(bounds).flatMap((bound) => {
    const name = typeNameOf(bound, context, NO_HOLDERS)
    return name === null ? [] : [name]
  })
  return [...new Set(names)]
}

/** The type parameters an item declares, with those of the `impl` or the trait it is written in. */
export function typeParametersAround(item: Node): Set<string> {
  const names = new Set<string>()
  for (let at: Node | null = item; at !== null; at = at.parent) {
    for (const name of typeParameterNames(at.childForFieldName("type_parameters"))) names.add(name)
    if (at.type === "source_file") break
  }
  return names
}

/** The `impl` or the trait an item is written directly in. */
export function ownerOf(item: Node): Node | null {
  const list = item.parent
  if (list?.type !== "declaration_list") return null
  const owner = list.parent
  return owner?.type === "impl_item" || owner?.type === "trait_item" ? owner : null
}

/** The type `Self` names in an item: its `impl`'s type, or its trait. */
export function selfTypeOf(item: Node): string | null {
  for (let at: Node | null = item; at !== null; at = at.parent) {
    if (at.type === "impl_item") return implTypeName(at)
    if (at.type === "trait_item") return at.childForFieldName("name")?.text ?? null
  }
  return null
}

export function typeContextOf(item: Node): TypeReading {
  return { typeParameters: typeParametersAround(item), self: selfTypeOf(item) }
}
