import { calleeName, readStaticString, type SyntaxNode, unwrapValue } from "@aburi/core"
import type { FastifyImports } from "./imports"
import { argumentsOf, objectEntries } from "./syntax"

/** `Fastify(…)`, `F.fastify(…)` or `require("fastify")(…)`: a call that makes an instance. */
function isFactoryCall(call: SyntaxNode, imports: FastifyImports): boolean {
  return callsImported(call, imports.factories, imports.factoryMembers, "fastify")
}

/** `fp(…)` or `require("fastify-plugin")(…)`: a call that runs a plugin in its parent's context. */
function isWrapperCall(call: SyntaxNode, imports: FastifyImports): boolean {
  return callsImported(call, imports.wrappers, imports.wrapperMembers, "fastify-plugin")
}

/** The call an instance is made by, past the type provider it is given; null for any other value. */
export function factoryCallOf(value: SyntaxNode, imports: FastifyImports): SyntaxNode | null {
  const made = providedFrom(value)?.instance ?? null
  return made !== null && made.type === "call_expression" && isFactoryCall(made, imports)
    ? made
    : null
}

/** The name `server` is another name for in `const server = fastify.withTypeProvider<T>()`. */
export function providerAliasOf(value: SyntaxNode): string | null {
  const provided = providedFrom(value)
  if (provided === null || !provided.typed) return null
  return provided.instance.type === "identifier" ? provided.instance.text : null
}

// `withTypeProvider` hands back the instance it is called on, typed for the provider.
export const TYPE_PROVIDER = "withTypeProvider"

function providedFrom(value: SyntaxNode): { instance: SyntaxNode; typed: boolean } | null {
  let cursor = unwrapValue(value)
  let typed = false
  while (cursor.type === "call_expression" && calleeName(cursor)?.leaf === TYPE_PROVIDER) {
    const callee = cursor.childForFieldName("function")
    const object = callee === null ? null : unwrapValue(callee).childForFieldName("object")
    if (object === null || object === undefined) return null
    cursor = unwrapValue(object)
    typed = true
  }
  return { instance: cursor, typed }
}

/** What `fastify-plugin` is handed, and whether it runs the plugin in its parent's context. */
export interface Wrapped {
  readonly plugin: SyntaxNode
  readonly sharesContext: boolean
}

export function wrapperOf(value: SyntaxNode, imports: FastifyImports): Wrapped | null {
  const call = unwrapValue(value)
  if (call.type !== "call_expression" || !isWrapperCall(call, imports)) return null
  const [plugin, options] = argumentsOf(call)
  if (plugin === undefined) return null
  // fastify-plugin skips the new context unless `encapsulate` is `true` itself.
  const encapsulate = options === undefined ? undefined : objectEntries(options)?.entries
  const asked = encapsulate?.get("encapsulate")
  return { plugin, sharesContext: asked === undefined || unwrapValue(asked).type !== "true" }
}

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
