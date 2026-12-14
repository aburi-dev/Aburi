import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

export interface HandlerShapeOptions {
  /** Whether the framework flattens arrays of handlers, as Express does, so an array may hold one. */
  readonly flattensArrays: boolean
}

/**
 * Whether a value may be the function a framework calls for a request: a function written in place,
 * a name or a member that may hold one, a call that may build one, or a choice between them.
 */
export function isHandlerShaped(node: SyntaxNode, options: HandlerShapeOptions): boolean {
  const value = unwrapValue(node)
  switch (value.type) {
    // A framework calls a handler and never iterates what it returns, so a generator is not one.
    case "arrow_function":
    case "function_expression":
    case "method_definition":
    case "identifier":
    case "shorthand_property_identifier":
    case "member_expression":
    case "subscript_expression":
    // What a call is handed is not examined: a handler factory is often handed options alone.
    case "call_expression":
      return true
    case "array":
    case "spread_element":
      return (
        options.flattensArrays &&
        writtenChildren(value).some((entry) => isHandlerShaped(entry, options))
      )
    case "ternary_expression":
    case "binary_expression":
      return choiceBranches(value).some((branch) => isHandlerShaped(branch, options))
    // `new` and `await` ordinarily hand a route method data (`new FormData(form)`, `await load()`).
    default:
      return false
  }
}

// `&&` is left out: `enabled && handler` hands the framework `false` when it is off.
const FALLBACK_OPERATORS: ReadonlySet<string> = new Set(["||", "??"])

/** The values a choice may hand on: a ternary's two branches, or both sides of `||` and `??`. */
function choiceBranches(node: SyntaxNode): SyntaxNode[] {
  const value = unwrapValue(node)
  const [first, second] =
    value.type === "ternary_expression"
      ? [value.childForFieldName("consequence"), value.childForFieldName("alternative")]
      : value.type === "binary_expression" &&
          FALLBACK_OPERATORS.has(value.childForFieldName("operator")?.type ?? "")
        ? [value.childForFieldName("left"), value.childForFieldName("right")]
        : [null, null]
  return [first, second].filter((branch): branch is SyntaxNode => branch !== null)
}
