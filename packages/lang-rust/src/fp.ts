import { type Descent, descend, resultOf } from "@aburi/core"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtKind } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { expressionOf, statementsOf } from "./ast"
import { armsOf, coversEveryVariant } from "./matches"
import type { Scopes } from "./scopes"
import { isAsync, variantsOf } from "./signature"
import { pathSegments, selfTypeOf } from "./types"

/** The `fp:` vocabulary this plugin writes on `extKind`, which its manifest declares. */
export const FP_EXT_KINDS = {
  sum: "fp:adt:sum",
  product: "fp:adt:product",
  enum: "fp:adt:enum",
  match: "fp:match",
  exhaustive: "fp:match:exhaustive",
} as const

export const FP_EFFECT_PREFIX = "fp:effect"

/**
 * An enum's shape as an algebraic data type: every variant without data is a C-like enum, one
 * variant with data a product, and any other a sum.
 */
export function adtKindOf(enumItem: Node): ExtKind {
  const variants = variantsOf(enumItem)
  const [only, ...more] = variants
  if (only !== undefined && variants.every((variant) => !variant.payload)) return FP_EXT_KINDS.enum
  if (only?.payload === true && more.length === 0) return FP_EXT_KINDS.product
  return FP_EXT_KINDS.sum
}

/**
 * What a function's or a method's own construct is: the deferred computation it gives back, an
 * `async fn`'s or a `Future`'s or a `Stream`'s, which takes precedence; else the `match` its body
 * is, exhaustive where its arms name every variant of one enum the module declares, or of the
 * prelude's `Option` or `Result`. Null for any other.
 */
export function callableExtKind(definition: Node, scopes: Scopes): ExtKind {
  const effect = effectKindOf(definition)
  if (effect !== null) return `${FP_EFFECT_PREFIX}:${effect}`
  const match = soleMatchOf(definition.childForFieldName("body"))
  if (match === null) return null
  const variantsByEnum = (name: string): readonly string[] | null => {
    const types = (scopes.moduleOf(definition).items.get(name) ?? []).filter(
      (item) => !VALUE_ITEMS.has(item.type),
    )
    const [declared, ...more] = types
    if (declared?.type !== "enum_item" || more.length > 0) return null
    return variantsOf(declared).map((variant) => variant.name)
  }
  return coversEveryVariant(armsOf(match), variantsByEnum, selfTypeOf(definition))
    ? FP_EXT_KINDS.exhaustive
    : FP_EXT_KINDS.match
}

// A function, a const or a static is a value, which Rust lets share its name with a type.
const VALUE_ITEMS: ReadonlySet<string> = new Set(["function_item", "const_item", "static_item"])

// The body is the match when it holds nothing else: `fn area(&self) -> f64 { match self { … } }`.
function soleMatchOf(body: Node | null): Node | null {
  const statements = statementsOf(body)
  const [only] = statements
  if (statements.length !== 1 || only === undefined) return null
  const expression = expressionOf(only)
  return expression.type === "match_expression" ? expression : null
}

/** `future` for an `async fn`, and for the `Future` or the `Stream` a return type is; else null. */
export function effectKindOf(definition: Node): string | null {
  if (isAsync(definition)) return "future"
  return descend(effectOfType(definition.childForFieldName("return_type")))
}

// The traits and the aliases futures-util names them by, each the wrapper's kind.
const EFFECT_OF_TRAIT: ReadonlyMap<string, string> = new Map([
  ["Future", "future"],
  ["IntoFuture", "future"],
  ["BoxFuture", "future"],
  ["LocalBoxFuture", "future"],
  ["Stream", "stream"],
  ["BoxStream", "stream"],
  ["LocalBoxStream", "stream"],
])

// `impl Future<Output = T> + Send`, `Pin<Box<dyn Future<Output = T>>>` and `BoxFuture<'_, T>` alike.
const WRAPPERS: ReadonlySet<string> = new Set(["Pin", "Box"])

function* effectOfType(written: Node | null): Descent<string | null> {
  let node = written
  while (node !== null) {
    switch (node.type) {
      case "abstract_type":
      case "dynamic_type":
        node = node.childForFieldName("trait")
        continue
      case "bounded_type":
        return yield* resultOf(firstEffect(writtenChildren(node)))
      case "generic_type": {
        const name = pathSegments(node.childForFieldName("type"))?.at(-1) ?? null
        if (name !== null && WRAPPERS.has(name)) {
          const args = node.childForFieldName("type_arguments")
          return yield* resultOf(firstEffect(args === null ? [] : writtenChildren(args)))
        }
        return name === null ? null : (EFFECT_OF_TRAIT.get(name) ?? null)
      }
      case "type_identifier":
      case "scoped_type_identifier": {
        const name = pathSegments(node)?.at(-1)
        return name === undefined ? null : (EFFECT_OF_TRAIT.get(name) ?? null)
      }
      default:
        return null
    }
  }
  return null
}

function* firstEffect(types: readonly Node[]): Descent<string | null> {
  for (const type of types) {
    const effect = yield* resultOf(effectOfType(type))
    if (effect !== null) return effect
  }
  return null
}
