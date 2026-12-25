import type { DeclaredProtocol, EndpointRequest, RouteDeclaration, TrpcMethod } from "@aburi/types"
import { toNfc } from "../codepoints"
import { isRecord } from "../collections"
import { isQnameSegment } from "../id"
import { canonicalRoutePath, isEndpointMethod, requestPathOf, trpcPathKeys } from "./endpoint-path"

function protocolOf(value: unknown): DeclaredProtocol | null {
  return value === "http" || value === "trpc" ? value : null
}

function nfcString(value: unknown): string | null {
  return typeof value === "string" ? toNfc(value) : null
}

/** A declaration the core leaves out, and why. */
export interface RefusedDeclaration {
  readonly refused: string
}

/** What the scan says of a declaration it leaves out, and the plugin that made it. */
export interface RefusedDeclarationNote {
  readonly plugin: string
  readonly message: string
}

export function isRefused(written: object | null): written is RefusedDeclaration {
  return written !== null && "refused" in written
}

const DESCRIBED_MAX_LENGTH = 200

/** A declaration as a warning shows it: its JSON, cut short. */
export function describeDeclared(declared: unknown): string {
  let text: string | undefined
  try {
    text = JSON.stringify(declared)
  } catch {
    text = undefined
  }
  if (text === undefined) return `a value of type ${typeof declared}`
  return text.length > DESCRIBED_MAX_LENGTH ? `${text.slice(0, DESCRIBED_MAX_LENGTH)}...` : text
}

/**
 * A route declaration a framework plugin makes, spelled in NFC and its path in its one spelling;
 * refused, with the reason, where it is outside the grammar and the matcher would read it wrong.
 */
export function writtenRouteDeclaration(declared: unknown): RouteDeclaration | RefusedDeclaration {
  if (!isRecord(declared)) return { refused: "it is not an object" }
  const protocol = protocolOf(declared.protocol)
  if (protocol === null) return { refused: "its protocol is neither http nor trpc" }
  const on = declared.on === undefined ? undefined : nfcString(declared.on)
  if (on === null || (on !== undefined && !isQnameSegment(on))) {
    return { refused: "its on is not a name a file binds" }
  }
  const scope = on === undefined ? {} : { on }
  if (declared.kind === "scope") {
    if (declared.root !== undefined && typeof declared.root !== "boolean") {
      return { refused: "its root is not a boolean" }
    }
    return { kind: "scope", protocol, ...scope, ...(declared.root === true ? { root: true } : {}) }
  }
  if (declared.kind !== "endpoint" && declared.kind !== "mount") {
    return { refused: "its kind is none of endpoint, mount and scope" }
  }
  const path = routePathOf(protocol, declared.path)
  if (path === null) return { refused: `its path is outside the ${protocol} route grammar` }
  if (declared.kind === "mount") {
    const name = nfcString(declared.name)?.trim() ?? ""
    if (name.length === 0) return { refused: "it names nothing to mount" }
    return { kind: "mount", protocol, path, ...scope, name }
  }
  const method = nfcString(declared.method)
  if (method === null || !isEndpointMethod(protocol, method)) {
    return { refused: `its method is outside the ${protocol} grammar` }
  }
  if (protocol === "trpc") {
    return { kind: "endpoint", protocol, method: method as TrpcMethod, path, ...scope }
  }
  if (declared.fallback !== undefined && typeof declared.fallback !== "boolean") {
    return { refused: "its fallback is not a boolean" }
  }
  const fallback = declared.fallback === true ? { fallback: true } : {}
  return { kind: "endpoint", protocol, method, path, ...scope, ...fallback }
}

function routePathOf(protocol: DeclaredProtocol, declared: unknown): string | null {
  const written = nfcString(declared)
  if (written === null) return null
  if (protocol === "http") return canonicalRoutePath(written)
  return trpcPathKeys(written) === null ? null : written
}

/**
 * The request an effect plugin reports, as the Effect records it: `null` where it asks for none the
 * scan could serve, refused, with the reason, where it is outside the grammar.
 */
export function writtenRequest(declared: unknown): EndpointRequest | RefusedDeclaration | null {
  if (!isRecord(declared)) return { refused: "it is not an object" }
  const protocol = protocolOf(declared.protocol)
  if (protocol === null) return { refused: "its protocol is neither http nor trpc" }
  const method = nfcString(declared.method)
  if (method === null || !isEndpointMethod(protocol, method)) {
    return { refused: `its method is outside the ${protocol} grammar` }
  }
  if (protocol === "http") {
    const url = nfcString(declared.url)
    if (url === null) return { refused: "its url is not a string" }
    const path = requestPathOf(url)
    return path === null ? null : { protocol, method, path }
  }
  const path = nfcString(declared.path)
  const keys = path === null ? null : trpcPathKeys(path)
  if (path === null || keys === null) return { refused: "its path is outside the trpc grammar" }
  return keys.length === 0 ? null : { protocol, method, path }
}
