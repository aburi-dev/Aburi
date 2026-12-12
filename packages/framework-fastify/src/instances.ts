import { calleeName, readStaticString, type SyntaxNode, unwrapValue } from "@aburi/core"
import type { FastifyImports } from "./imports"
import { argumentsOf } from "./syntax"

/** `Fastify(…)`, `F.fastify(…)` or `require("fastify")(…)`: a call that makes an instance. */
export function isFactoryCall(call: SyntaxNode, imports: FastifyImports): boolean {
  return callsImported(call, imports.factories, imports.factoryMembers, "fastify")
}

/** `fp(…)` or `require("fastify-plugin")(…)`: a call that runs a plugin in its parent's context. */
export function isWrapperCall(call: SyntaxNode, imports: FastifyImports): boolean {
  return callsImported(call, imports.wrappers, imports.wrapperMembers, "fastify-plugin")
}

/** The call an instance is made by, past the type provider it is given; null for any other value. */
export function factoryCallOf(value: SyntaxNode, imports: FastifyImports): SyntaxNode | null {
  let cursor = unwrapValue(value)
  while (cursor.type === "call_expression" && calleeName(cursor)?.leaf === TYPE_PROVIDER) {
    const callee = cursor.childForFieldName("function")
    const object = callee === null ? null : unwrapValue(callee).childForFieldName("object")
    if (object === null || object === undefined) return null
    cursor = unwrapValue(object)
  }
  return cursor.type === "call_expression" && isFactoryCall(cursor, imports) ? cursor : null
}

// `withTypeProvider` hands back the instance it is called on, typed for the provider.
const TYPE_PROVIDER = "withTypeProvider"

function callsImported(
  call: SyntaxNode,
  names: ReadonlySet<string>,
  members: ReadonlyMap<string, ReadonlySet<string>>,
  specifier: string,
): boolean {
  const written = call.childForFieldName("function")
  if (written === null) return false
  const callee = unwrapValue(written)
  if (callee.type === "identifier") return names.has(callee.text)
  if (callee.type === "member_expression") {
    const object = callee.childForFieldName("object")
    const property = callee.childForFieldName("property")?.text ?? ""
    return object?.type === "identifier" && members.get(object.text)?.has(property) === true
  }
  return callee.type === "call_expression" && requires(callee, specifier)
}

function requires(call: SyntaxNode, specifier: string): boolean {
  const callee = call.childForFieldName("function")
  if (callee?.type !== "identifier" || callee.text !== "require") return false
  const [only, ...rest] = argumentsOf(call)
  return (
    only !== undefined && rest.length === 0 && readStaticString(unwrapValue(only)) === specifier
  )
}
