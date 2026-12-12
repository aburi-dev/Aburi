import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  middlewareNames,
  readStaticString,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkCall, OpaqueAstNode, SymbolCandidate } from "@aburi/types"

/**
 * The functions h3 and Nitro build an event handler with, v1 and v2 alike. Nuxt and Nitro
 * auto-import them, so they are recognised by the name they are called by.
 */
const HANDLER_DEFINERS: ReadonlySet<string> = new Set([
  "defineHandler",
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
  "defineEventHandler",
  "eventHandler",
])

/** h3 v1 runs `onRequest`, and h3 v2 `middleware`, ahead of the handler. */
const AHEAD_KEYS: ReadonlySet<string> = new Set(["onRequest", "middleware"])

/** What runs after the handler, or as it, that the object hands over. */
const OTHER_KEYS: ReadonlySet<string> = new Set(["handler", "onBeforeResponse"])

export interface HandlerReading {
  /** Whether the value is built by one of h3's or Nitro's handler definers. */
  readonly defined: boolean
  readonly middleware: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

const UNREAD: HandlerReading = { defined: false, middleware: [], calls: [] }

/** What the handler a module default-exports runs, read from the definer call that builds it. */
export function readHandler(symbol: SymbolCandidate<OpaqueAstNode>): HandlerReading {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  if (value?.type !== "call_expression") return UNREAD
  const definer = calleeName(value)?.leaf
  if (definer === undefined || !HANDLER_DEFINERS.has(definer)) return UNREAD
  const [first] = writtenChildren(value.childForFieldName("arguments"))
  if (first === undefined) return { ...UNREAD, defined: true }
  const handed = unwrapValue(first)
  if (handed.type !== "object" || !OBJECT_DEFINERS.has(definer)) {
    return { defined: true, middleware: [], calls: referenceCalls([handed]) }
  }
  const middleware: string[] = []
  const calls: FrameworkCall[] = []
  for (const member of writtenChildren(handed)) {
    const key = memberKey(member)
    if (key === null || !(AHEAD_KEYS.has(key) || OTHER_KEYS.has(key))) continue
    const read = readMember(member)
    if (AHEAD_KEYS.has(key)) middleware.push(...read.names)
    calls.push(...read.calls)
  }
  return { defined: true, middleware, calls }
}

function memberKey(member: SyntaxNode): string | null {
  if (member.type === "shorthand_property_identifier") return member.text
  if (member.type !== "pair") return null
  const key = member.childForFieldName("key")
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
  const value = member.childForFieldName("value")
  const handed = value === null ? [] : flattened(value)
  return { names: middlewareNames(handed), calls: referenceCalls(handed) }
}

/** h3 takes one function or an array of them. */
function flattened(value: SyntaxNode): SyntaxNode[] {
  const unwrapped = unwrapValue(value)
  return unwrapped.type === "array" ? writtenChildren(unwrapped) : [unwrapped]
}
