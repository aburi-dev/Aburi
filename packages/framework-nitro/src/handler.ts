import {
  asSyntaxNode,
  calledNode,
  calleeName,
  curriedArguments,
  declaratorValue,
  middlewareNames,
  readStaticString,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  wrapperName,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkCall, OpaqueAstNode, SymbolCandidate } from "@aburi/types"
import type { NitroLayout } from "./files"

/**
 * The functions h3 and Nitro build an event handler with, v1 and v2 alike. Nuxt and Nitro 2
 * auto-import them, so they are recognised by the name they are called by; Nitro 3 imports them
 * under the same names.
 */
const HANDLER_DEFINERS: ReadonlySet<string> = new Set([
  "defineHandler",
  "defineValidatedHandler",
  "defineEventHandler",
  "eventHandler",
  "defineCachedHandler",
  "defineCachedEventHandler",
  "cachedEventHandler",
  "defineLazyEventHandler",
  "lazyEventHandler",
  "defineWebSocketHandler",
  "defineMiddleware",
  "fromNodeMiddleware",
  "defineNodeHandler",
  "defineNodeMiddleware",
])

/** The definers that also take an object naming the handler beside what runs around it. */
const OBJECT_DEFINERS: ReadonlySet<string> = new Set([
  "defineHandler",
  "defineValidatedHandler",
  "defineEventHandler",
  "eventHandler",
])

/** The definers h3 2 alone has, whose object runs `middleware` ahead of the handler. */
const H3_2_DEFINERS: ReadonlySet<string> = new Set(["defineHandler", "defineValidatedHandler"])

/** What an object handler's keys hand h3, by the h3 version that runs them. */
interface ObjectKeys {
  /** What runs ahead of the handler. */
  readonly ahead: ReadonlySet<string>
  /** What runs as the handler, or after it. */
  readonly other: ReadonlySet<string>
}

const H3_1_KEYS: ObjectKeys = {
  ahead: new Set(["onRequest"]),
  other: new Set(["handler", "onBeforeResponse"]),
}

const H3_2_KEYS: ObjectKeys = { ahead: new Set(["middleware"]), other: new Set(["handler"]) }

/** Where the h3 version is not known, the keys of both. */
const EITHER_KEYS: ObjectKeys = {
  ahead: new Set([...H3_1_KEYS.ahead, ...H3_2_KEYS.ahead]),
  other: new Set([...H3_1_KEYS.other, ...H3_2_KEYS.other]),
}

/** A WebSocket handler's hooks; `upgrade` runs ahead of the connection and may refuse it. */
const WEBSOCKET_KEYS: ObjectKeys = {
  ahead: new Set(["upgrade"]),
  other: new Set(["open", "message", "close", "error"]),
}

const WEBSOCKET_DEFINER = "defineWebSocketHandler"

export interface HandlerReading {
  /** Whether the value is built by one of h3's or Nitro's handler definers. */
  readonly defined: boolean
  readonly middleware: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

const UNREAD: HandlerReading = { defined: false, middleware: [], calls: [] }

const DEFINED: HandlerReading = { defined: true, middleware: [], calls: [] }

/**
 * What the handler a module default-exports runs, read from the call that builds it, in the app
 * at `layout`: a Nuxt app runs h3 1.
 */
export function readHandler(
  symbol: SymbolCandidate<OpaqueAstNode>,
  layout: NitroLayout,
): HandlerReading {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  return value === null ? UNREAD : readBuilt(unwrapValue(value), layout)
}

/**
 * A definer call, or a call to a wrapper of the app's own, which is named as middleware: what it
 * adds around the handler is not read, so swapping it for another is still a change of the route.
 */
function readBuilt(value: SyntaxNode, layout: NitroLayout): HandlerReading {
  if (!isNamedCall(value)) return UNREAD
  const callee = calleeName(value)
  const handed = curriedArguments(value).map((argument) => unwrapValue(argument))
  if (callee === null || !HANDLER_DEFINERS.has(callee.leaf)) {
    return merged(
      [wrapperName(value, (argument) => isNamedCall(unwrapValue(argument)))],
      handed.map((argument) => readHanded(argument, layout)),
    )
  }
  const [first] = handed
  if (first === undefined) return DEFINED
  if (first.type !== "object") return { ...readHanded(first, layout), defined: true }
  const keys = keysOf(callee.leaf, layout)
  return keys === null ? DEFINED : { ...readObject(first, keys, layout), defined: true }
}

/** A call of a name or a member, or of what such a call returns: `withAuth({ role: "admin" })(list)`. */
function isNamedCall(value: SyntaxNode): boolean {
  let call = value
  while (call.type === "call_expression" && calleeName(call) === null) {
    const callee = calledNode(call)
    if (callee === null) return false
    call = unwrapValue(callee)
  }
  return call.type === "call_expression"
}

/** A handler handed over by name is called; one a call builds is read as that call. */
function readHanded(value: SyntaxNode, layout: NitroLayout): HandlerReading {
  return value.type === "call_expression"
    ? readBuilt(value, layout)
    : { defined: false, middleware: [], calls: referenceCalls([value]) }
}

function keysOf(definer: string, layout: NitroLayout): ObjectKeys | null {
  if (definer === WEBSOCKET_DEFINER) return WEBSOCKET_KEYS
  if (!OBJECT_DEFINERS.has(definer)) return null
  if (H3_2_DEFINERS.has(definer)) return H3_2_KEYS
  return layout === "nuxt" ? H3_1_KEYS : EITHER_KEYS
}

/**
 * The keys of an object handler the h3 version runs, in the order written; a spread may hold any
 * of them, so it is named as what runs ahead.
 */
function readObject(object: SyntaxNode, keys: ObjectKeys, layout: NitroLayout): HandlerReading {
  const middleware: string[] = []
  const calls: FrameworkCall[] = []
  for (const member of writtenChildren(object)) {
    if (member.type === "spread_element") {
      middleware.push(...middlewareNames([member]))
      calls.push(...referenceCalls(writtenChildren(member)))
      continue
    }
    const key = memberKey(member)
    if (key === null) continue
    if (keys.ahead.has(key)) {
      const read = readMember(member)
      middleware.push(...read.names)
      calls.push(...read.calls)
      continue
    }
    if (!keys.other.has(key)) continue
    const value = member.type === "pair" ? member.childForFieldName("value") : null
    const built = value === null ? null : unwrapValue(value)
    if (built?.type === "call_expression") {
      const nested = readBuilt(built, layout)
      middleware.push(...nested.middleware)
      calls.push(...nested.calls)
      continue
    }
    calls.push(...readMember(member).calls)
  }
  return { defined: true, middleware, calls }
}

function merged(names: readonly string[], readings: readonly HandlerReading[]): HandlerReading {
  return {
    defined: readings.some((reading) => reading.defined),
    middleware: [...names, ...readings.flatMap((reading) => reading.middleware)],
    calls: readings.flatMap((reading) => reading.calls),
  }
}

function memberKey(member: SyntaxNode): string | null {
  if (member.type === "shorthand_property_identifier") return member.text
  if (member.type !== "pair" && member.type !== "method_definition") return null
  const key = member.childForFieldName(member.type === "pair" ? "key" : "name")
  if (key === null) return null
  return key.type === "property_identifier" ? key.text : readStaticString(key)
}

/** The functions a member hands h3, by name and as the calls h3 makes to them. */
function readMember(member: SyntaxNode): { names: string[]; calls: FrameworkCall[] } {
  if (member.type === "shorthand_property_identifier") {
    return {
      names: [member.text],
      calls: [{ target: member.text, line: member.startPosition.row + 1 }],
    }
  }
  const value = member.type === "pair" ? member.childForFieldName("value") : null
  const handed = value === null ? [] : flattened(value)
  return { names: middlewareNames(handed), calls: referenceCalls(handed) }
}

/** h3 takes one function or an array of them. */
function flattened(value: SyntaxNode): SyntaxNode[] {
  const unwrapped = unwrapValue(value)
  return unwrapped.type === "array" ? writtenChildren(unwrapped) : [unwrapped]
}
