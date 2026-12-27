import { readStaticString } from "./string-literal"
import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

type Loader = "import" | "require"

/** A module loaded in place, and what is read off it by name, empty for the whole of it. */
export interface LoadedModule {
  readonly by: Loader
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
  const loaded = value.type === "call_expression" ? moduleLoadedBy(value) : null
  return loaded === null ? null : { ...loaded, name: members.join(".") }
}

function awaited(written: SyntaxNode): SyntaxNode {
  const value = unwrapValue(written)
  const [operand] = value.type === "await_expression" ? writtenChildren(value) : []
  return operand === undefined ? value : unwrapValue(operand)
}

function moduleLoadedBy(call: SyntaxNode): Omit<LoadedModule, "name"> | null {
  const by = loaderCalled(call.childForFieldName("function"))
  // `import` takes the attributes it loads the module with after the specifier.
  const [specifier, ...rest] = writtenChildren(call.childForFieldName("arguments"))
  if (by === null || specifier === undefined || (by === "require" && rest.length > 0)) return null
  const module = readStaticString(unwrapValue(specifier))
  return module === null ? null : { by, module }
}

function loaderCalled(callee: SyntaxNode | null): Loader | null {
  if (callee?.type === "import") return "import"
  return callee?.type === "identifier" && callee.text === "require" ? "require" : null
}
