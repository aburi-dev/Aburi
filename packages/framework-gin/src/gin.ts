import { importedCalleeOf, isRecordedCall, namedTypeOf, scopesOf } from "@aburi/go-support"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"

export const GIN_MODULE = "github.com/gin-gonic/gin"

/** What a type of gin's is to a route: what registers one, what answers one, or the request itself. */
export type GinRole = "engine" | "group" | "handler" | "context"

const ROLE_BY_TYPE: ReadonlyMap<string, GinRole> = new Map([
  ["Engine", "engine"],
  ["RouterGroup", "group"],
  ["IRouter", "group"],
  ["IRoutes", "group"],
  ["IQueryRoutes", "group"],
  ["HandlerFunc", "handler"],
  ["Context", "context"],
])

/** What a type written in the file is to gin, a pointer to it included; null for no type of gin's. */
export function ginRoleOf(type: Node): GinRole | null {
  const [pkg = "", name = ""] = namedTypeOf(type)?.split(".") ?? []
  if (scopesOf(type.tree).file.imports.get(pkg)?.path !== GIN_MODULE) return null
  return ROLE_BY_TYPE.get(name) ?? null
}

/** The function of gin's a call calls, `Default` for `gin.Default()`. */
export function ginFunctionOf(call: Node): string | null {
  const callee = isRecordedCall(call) ? importedCalleeOf(call) : null
  return callee?.path === GIN_MODULE ? callee.member : null
}

/** What gin makes an engine with. */
export const ENGINE_MAKERS: ReadonlySet<string> = new Set(["Default", "New"])

/** The one value a function gives back, as its type; null where it gives none or several. */
export function resultTypeOf(definition: Node): Node | null {
  const result = definition.childForFieldName("result")
  if (result?.type !== "parameter_list") return result
  const [only, ...more] = writtenChildren(result)
  return only === undefined || more.length > 0 ? null : only.childForFieldName("type")
}
