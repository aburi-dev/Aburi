import { readStaticString, type SyntaxNode, unwrapValue, writtenChildren } from "@aburi/core"

export const REQUIRE = "require"

/** A module loaded in place, and what is read off it by name, empty for the whole of it. */
export interface RequiredModule {
  readonly module: string
  readonly name: string
}

/** What `require("./users")` or a member of one, `require("./users").router`, loads. */
export function requiredModule(written: SyntaxNode): RequiredModule | null {
  const members: string[] = []
  let value = unwrapValue(written)
  while (value.type === "member_expression") {
    const object = value.childForFieldName("object")
    const property = value.childForFieldName("property")
    if (object === null || property?.type !== "property_identifier") return null
    members.unshift(property.text)
    value = unwrapValue(object)
  }
  const module = value.type === "call_expression" ? specifierRequiredBy(value) : null
  return module === null ? null : { module, name: members.join(".") }
}

function specifierRequiredBy(call: SyntaxNode): string | null {
  const callee = call.childForFieldName("function")
  if (callee?.type !== "identifier" || callee.text !== REQUIRE) return null
  const [only, ...rest] = writtenChildren(call.childForFieldName("arguments"))
  return only === undefined || rest.length > 0 ? null : readStaticString(unwrapValue(only))
}
