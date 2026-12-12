import { decodeStringLiteral } from "./string-literal"
import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

/**
 * The name of the property an object key makes, as code reading the object spells it: `"by-id"`,
 * `["by-id"]` and `` [`by-id`] `` are `by-id`, and `0x10` is `16`. Null for a key only run time
 * decides.
 */
export function propertyKeyName(key: SyntaxNode): string | null {
  switch (key.type) {
    case "property_identifier":
      return key.text
    case "number":
      return numberKeyName(key.text)
    case "string":
    case "template_string": {
      const { value, whole } = decodeStringLiteral(key)
      return whole ? value : null
    }
    case "computed_property_name": {
      const [expression] = writtenChildren(key)
      return expression === undefined ? null : propertyKeyName(unwrapValue(expression))
    }
    default:
      return null
  }
}

// A number key names its property by its value, so `0x10`, `1_6` and `16` are one key.
function numberKeyName(text: string): string {
  const digits = text.replaceAll("_", "")
  return BIGINT_LITERAL.test(digits)
    ? BigInt(digits.slice(0, -1)).toString()
    : String(Number(digits))
}

const BIGINT_LITERAL = /^(?:0[box][\da-f]+|\d+)n$/i
