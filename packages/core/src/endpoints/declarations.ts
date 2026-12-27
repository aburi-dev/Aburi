import type { DeclaredProtocol, EndpointRequest, RouteDeclaration, TrpcMethod } from "@aburi/types"
import { writtenReceiver } from "../call-site"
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
    const at = declared.at === undefined ? undefined : routePathsOf(protocol, declared.at)
    if (at === null)
      return { refused: `its at is no list of paths in the ${protocol} route grammar` }
    const prefix =
      declared.prefix === undefined ? undefined : routePathOf(protocol, declared.prefix)
    if (prefix === null) {
      return { refused: `its prefix is outside the ${protocol} route grammar` }
    }
    return {
      kind: "scope",
      protocol,
      ...scope,
      ...(declared.root === true ? { root: true } : {}),
      ...(at === undefined ? {} : { at }),
      ...(prefix === undefined ? {} : { prefix }),
    }
  }
  if (declared.kind !== "endpoint" && declared.kind !== "mount") {
    return { refused: "its kind is none of endpoint, mount and scope" }
  }
  const path = routePathOf(protocol, declared.path)
  if (path === null) return { refused: `its path is outside the ${protocol} route grammar` }
  if (declared.kind === "mount") {
    const name = nfcString(declared.name)?.trim() ?? ""
    const module = declared.module === undefined ? undefined : nfcString(declared.module)
    if (module === null || module === "") return { refused: "its module is no specifier" }
    if (module === undefined && name.length === 0) return { refused: "it names nothing to mount" }
    if (declared.replacesPrefix !== undefined && typeof declared.replacesPrefix !== "boolean") {
      return { refused: "its replacesPrefix is not a boolean" }
    }
    return {
      kind: "mount",
      protocol,
      path,
      ...scope,
      name,
      ...(module === undefined ? writtenReceiver(declared) : { module }),
      ...(declared.replacesPrefix === true ? { replacesPrefix: true } : {}),
    }
  }
  const method = nfcString(declared.method)
  if (method === null || !isEndpointMethod(protocol, method)) {
    return { refused: `its method is outside the ${protocol} grammar` }
  }
  if (declared.member !== undefined && typeof declared.member !== "boolean") {
    return { refused: "its member is not a boolean" }
  }
  if (declared.member === true && on !== undefined) {
    return { refused: "it is a member's and on a name at once" }
  }
  const placed = declared.member === true ? { member: true } : scope
  const handler = declared.handler === undefined ? undefined : nfcString(declared.handler)?.trim()
  if (handler !== undefined && protocol === "trpc") {
    return { refused: "it names a handler, which no procedure is registered with" }
  }
  if (declared.handler !== undefined && (handler === undefined || handler.length === 0)) {
    return { refused: "its handler names nothing" }
  }
  if (handler !== undefined && declared.member === true) {
    return { refused: "it is a member's and a handler's at once" }
  }
  if (protocol === "trpc") {
    return { kind: "endpoint", protocol, method: method as TrpcMethod, path, ...placed }
  }
  if (declared.fallback !== undefined && typeof declared.fallback !== "boolean") {
    return { refused: "its fallback is not a boolean" }
  }
  const fallback = declared.fallback === true ? { fallback: true } : {}
  return {
    kind: "endpoint",
    protocol,
    method,
    path,
    ...placed,
    ...fallback,
    ...(handler === undefined ? {} : { handler, ...writtenReceiver(declared) }),
  }
}

function routePathsOf(protocol: DeclaredProtocol, declared: unknown): string[] | null {
  if (!Array.isArray(declared)) return null
  const paths = declared.map((path) => routePathOf(protocol, path))
  return paths.every((path) => path !== null) ? paths : null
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
