import { readStaticString } from "./string-literal"
import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

/** A module loaded in place, and what is read off it by name, empty for the whole of it. */
export interface LoadedModule {
  readonly module: string
  readonly name: string
}

/**
 * What `require("./users")` or `import("./users")` loads, or a member of either:
 * `require("./users").router`, `(await import("./users")).default`.
 */
export function loadedModule(written: SyntaxNode): LoadedModule | null {
  const members: string[] = []
  let value = awaited(written)
  while (value.type === "member_expression") {
    const object = value.childForFieldName("object")
    const property = value.childForFieldName("property")
    if (object === null || property?.type !== "property_identifier") return null
    members.unshift(property.text)
    value = awaited(object)
  }
  const module = value.type === "call_expression" ? specifierLoadedBy(value) : null
  return module === null ? null : { module, name: members.join(".") }
}

function awaited(written: SyntaxNode): SyntaxNode {
  const value = unwrapValue(written)
  const [operand] = value.type === "await_expression" ? writtenChildren(value) : []
  return operand === undefined ? value : unwrapValue(operand)
}

function specifierLoadedBy(call: SyntaxNode): string | null {
  const callee = call.childForFieldName("function")
  const loads =
    callee?.type === "import" || (callee?.type === "identifier" && callee.text === "require")
  // `import` takes the attributes it loads the module with after the specifier.
  const [specifier, ...rest] = writtenChildren(call.childForFieldName("arguments"))
  if (!loads || specifier === undefined || (callee.type !== "import" && rest.length > 0)) {
    return null
  }
  return readStaticString(unwrapValue(specifier))
}
