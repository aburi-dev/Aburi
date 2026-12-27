import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  endsWithSegments,
  importBindingOfPath,
  moduleSegments,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { joinedUrl, statedOption, writtenOption } from "@aburi/plugin-registry/requests"
import type { CallCandidate } from "@aburi/types"
import type { SourceCall } from "./made-client"
import { withoutParameters } from "./openapi-clients"
import { type ArgumentPosition, type RequestFunction, requestFunctionsOf } from "./options"
import type { ReadRequest } from "./read-request"

/** A call of a function `pluginOptions` names, by the positions it names. */
export function readConfiguredCall(source: SourceCall): ReadRequest | null {
  const { call, ctx } = source
  const named = requestFunctionsOf(ctx.config).find((each) => calls(source, each))
  if (named === undefined) return null
  const url = textAt(call, named.url)
  const method = typeof named.method === "string" ? named.method : textAt(call, named.method)
  return {
    method: (method || UNSPELLED).toUpperCase(),
    url: url === null ? UNSPELLED : joinedUrl(named.baseUrl, withoutPathParameters(url)),
    clauses: requestClauses(call, optionsIndexOf(named)),
    confidence: "high",
  }
}

function calls({ call, segments, ctx, origin }: SourceCall, named: RequestFunction): boolean {
  if (named.module === null) return call.target === named.name
  if (call.localHead === true || call.unboundHead === true) return false
  const bound = importBindingOfPath(ctx.file.imports, segments, origin)
  if (bound === null) return false
  if (!endsWithSegments(moduleSegments(bound.edge.source), named.module)) return false
  const path = bound.imported === "*" ? bound.past : [bound.imported, ...bound.past]
  return path.join(".") === named.name
}

function textAt(call: CallCandidate, { index, member }: ArgumentPosition): string | null {
  if (member === null) return spelledArgument(call, index, { whole: true })
  const stated = statedOption(writtenOption(call, index, member), "")
  return stated === "" || stated === UNSPELLED ? null : stated
}

/** The argument the request's options are in: the one the method or the URL is a member of. */
function optionsIndexOf({ url, method }: RequestFunction): number {
  if (typeof method === "object" && method.member !== null) return method.index
  return url.member === null ? url.index + 1 : url.index
}

/** A path as a request function takes it before it writes the parameters in: `{id}`, or `:id`. */
function withoutPathParameters(path: string): string {
  return withoutParameters(path).replace(/(^|\/):[^/?#]+/g, `$1${UNSPELLED}`)
}
