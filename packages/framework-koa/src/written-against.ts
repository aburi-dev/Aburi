import {
  calledNode,
  loadedModule,
  recordedFrameworks,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkClassifyContext } from "@aburi/types"
import { koaNamesOf } from "./library"
import { UNSAID_PATH } from "./paths"
import type { NameScope, Registration } from "./registrations"

const KOA = "koa"

/** What takes registrations by the names Koa's do, which only an import tells from them. */
const READ_ALIKE: ReadonlySet<string> = new Set(["express", "fastify", "hono", "vue", "nuxt"])

/**
 * Whether a value nothing in the file types may be read as Koa's by what is called on it: the file
 * imports one of Koa's packages, or imports none it could be another's of in a package that depends
 * on Koa and on no other.
 */
export function isWrittenAgainstKoa(ctx: FrameworkClassifyContext): boolean {
  const names = koaNamesOf(ctx)
  if (names.isImported) return true
  if ([...names.otherPackages].some((name) => READ_ALIKE.has(name))) return false
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  return recorded.includes(KOA) && !recorded.some((framework) => READ_ALIKE.has(framework))
}

/**
 * Whether any of them is a route as a router alone is given one: at a path it serves, which a cache's
 * `get` takes no such one of, and answered by what can be a function, as no body or options an HTTP
 * client is handed can.
 */
export function registersRoute(registrations: readonly Registration[], scope: NameScope): boolean {
  return registrations.some((each) => {
    if (each.kind !== "route") return false
    const last = each.handlers.at(-1)
    const isServedAt = each.paths.some(
      (path) => path?.startsWith("/") || path?.startsWith(UNSAID_PATH),
    )
    return isServedAt && last !== undefined && mayAnswer(last, scope)
  })
}

/** Whether a value may be a function: one it is written as, a name of one, or what is made of one. */
function mayAnswer(written: SyntaxNode, scope: NameScope): boolean {
  const unread = [written]
  const followed = new Set<string>()
  for (const each of unread) {
    const value = unwrapValue(each)
    if (FUNCTIONS.has(value.type) || loadedModule(value) !== null) return true
    switch (value.type) {
      case "identifier": {
        if (followed.has(value.text)) break
        followed.add(value.text)
        const held = scope.valueOf(value.text)
        if (held === undefined) return true
        if (held !== null) unread.push(held)
        break
      }
      case "member_expression":
        if (mayHoldFunctions(value, scope)) return true
        break
      case "call_expression": {
        const callee = calledNode(value)
        const maker = callee === null ? null : unwrapValue(callee)
        // `items.map((item) => item.id)` makes a list of what the function is handed.
        if (maker?.type === "member_expression" && !mayHoldFunctions(maker, scope)) break
        unread.push(...writtenChildren(value.childForFieldName("arguments")))
        break
      }
      case "array":
      case "spread_element":
        unread.push(...writtenChildren(value))
        break
    }
  }
  return false
}

/** Whether a member is read off an import, or off a value written to hold functions. */
function mayHoldFunctions(member: SyntaxNode, scope: NameScope): boolean {
  let holder = member
  while (holder.type === "member_expression") {
    const object = holder.childForFieldName("object")
    if (object === null) return false
    holder = unwrapValue(object)
  }
  if (holder.type !== "identifier") return false
  const held = scope.valueOf(scope.namedFor(holder.text))
  if (held === undefined) return true
  return held !== null && (HOLDS_FUNCTIONS.has(held.type) || loadedModule(held) !== null)
}

const FUNCTIONS: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_declaration",
  "function_expression",
  "generator_function_declaration",
])

const HOLDS_FUNCTIONS: ReadonlySet<string> = new Set([
  "class",
  "class_declaration",
  "new_expression",
  "object",
])

const NAMES_WHAT_SERVES = /app|koa|router|server/i

/**
 * Whether a name of a module written against Koa is an app or a router: one the module makes, or,
 * where it says nothing of the name, one that is given routes, or anything where it is named as one.
 */
export function isServed(
  name: string,
  registrations: readonly Registration[],
  module: NameScope,
  /** Where the registrations are written, which the names they are given are read in. */
  scope: NameScope = module,
): boolean {
  const held = module.heldBy(name)
  if (held !== null) return held === "app" || held === "router"
  if (module.names.fromOtherPackages.has(name)) return false
  return NAMES_WHAT_SERVES.test(name) || registersRoute(registrations, scope)
}
