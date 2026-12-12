import type { EndpointProtocol, EndpointRequest, RouteDeclaration } from "@aburi/types"
import { toNfc } from "../codepoints"
import { isRecord } from "../collections"
import { isQnameSegment } from "../id"
import {
  ANY,
  canonicalRoutePath,
  isEndpointMethod,
  requestPathOf,
  trpcPathKeys,
} from "./endpoint-path"

function protocolOf(value: unknown): EndpointProtocol | null {
  return value === "http" || value === "trpc" ? value : null
}

function nfcString(value: unknown): string | null {
  return typeof value === "string" ? toNfc(value) : null
}

/**
 * A route a framework plugin declares, spelled in NFC and its path in its one spelling; `null` for
 * one outside the grammar, which the matcher would read wrong.
 */
export function writtenRouteDeclaration(declared: unknown): RouteDeclaration | null {
  if (!isRecord(declared)) return null
  const protocol = protocolOf(declared.protocol)
  const written = nfcString(declared.path)
  if (protocol === null || written === null) return null
  const path = protocol === "http" ? canonicalRoutePath(written) : written
  if (path === null || (protocol === "trpc" && trpcPathKeys(path) === null)) return null
  const on = declared.on === undefined ? undefined : nfcString(declared.on)
  if (on === null || (on !== undefined && !isQnameSegment(on))) return null
  const scope = on === undefined ? {} : { on }
  if (declared.mount !== undefined) {
    const mount = nfcString(declared.mount)?.trim() ?? ""
    return mount.length === 0 ? null : { protocol, method: ANY, path, ...scope, mount }
  }
  const method = nfcString(declared.method)
  if (method === null || !isEndpointMethod(protocol, method)) return null
  return { protocol, method, path, ...scope }
}

/** The request an effect plugin reports, as the Effect records it; `null` where it asks for none. */
export function writtenRequest(declared: unknown): EndpointRequest | null {
  if (!isRecord(declared)) return null
  const protocol = protocolOf(declared.protocol)
  const method = nfcString(declared.method)
  if (protocol === null || method === null || !isEndpointMethod(protocol, method)) return null
  if (protocol === "http") {
    const url = nfcString(declared.url)
    const path = url === null ? null : requestPathOf(url)
    return path === null ? null : { protocol, method, path }
  }
  const path = nfcString(declared.path)
  const keys = path === null ? null : trpcPathKeys(path)
  return path === null || keys === null || keys.length === 0 ? null : { protocol, method, path }
}
