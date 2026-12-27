import {
  calledNode,
  isStringValue,
  loadedModule,
  propertyKeyName,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { dottedName, mayHoldHandler, pathText, textPieces } from "@aburi/javascript-support"
import type { KoaNames } from "./library"
import { pathWithin, UNSAID_PATH, type WrittenPath } from "./paths"

/** What an app or a router is, or a value one is made part of. */
export type HeldKind = "app" | "router" | "middleware" | "function" | "text" | "other"

/** What the names an expression reads hold where it is written. */
export interface NameScope {
  readonly names: KoaNames
  /** Null where the module does not say, as it does not of an import. */
  heldBy(name: string): HeldKind | null
  /** The name another only stands for, or the name itself. */
  namedFor(name: string): string
  /** The text a name is bound to for good; null where the module does not say one. */
  textOf(name: string): string | null
  /**
   * What a name is bound to, or the function or the class it names: null where the code does not
   * write it, as of a parameter, and undefined for a name nothing here binds, as an import.
   */
  valueOf(name: string): SyntaxNode | null | undefined
}

/** What serves requests, by the name it is reached by, or loaded in place. */
export interface Reference {
  readonly name: string
  readonly module?: string
}

interface RegistrationOf<K extends string> {
  readonly kind: K
  /** The method that makes it, as the module names it: `router.get`. */
  readonly by: string
  readonly paths: readonly WrittenPath[]
}

export interface RouteRegistration extends RegistrationOf<"route"> {
  /** Upper-case, `*` for every one; null where the module computes them. */
  readonly methods: readonly string[] | null
  /** What it hands the router to run, the last of which answers. */
  readonly handlers: readonly SyntaxNode[]
}

export interface UseRegistration extends RegistrationOf<"use"> {
  readonly handlers: readonly SyntaxNode[]
}

export interface MountRegistration extends RegistrationOf<"mount"> {
  readonly target: Reference
  /** Whether what is mounted can be nothing but an app or a router, as a function's name can. */
  readonly isCertain: boolean
}

export type Registration = RouteRegistration | UseRegistration | MountRegistration

/** What a chain of calls starts from: an app or a router it makes, or a name. */
export type ChainStart =
  | {
      readonly kind: "made"
      readonly holds: "app" | "router"
      readonly how: string
      /** The prefix it is made with: undefined for none, null where the module does not say it. */
      readonly prefix: WrittenPath | undefined
    }
  | { readonly kind: "named"; readonly name: string }

export interface Chain {
  readonly start: ChainStart
  /** In the order they are made. */
  readonly registrations: readonly Registration[]
  /** The prefix the chain's own `prefix()` sets; undefined where it calls none. */
  readonly prefix: WrittenPath | undefined
  /** What the chain hands back: the app or the router it starts from, a middleware, or neither. */
  readonly gives: "holder" | "middleware" | "other"
}

const ANY_METHOD = "*"
const ROOT = "/"

const ROUTE_METHODS: ReadonlyMap<string, string> = new Map([
  ["get", "GET"],
  ["post", "POST"],
  ["put", "PUT"],
  ["patch", "PATCH"],
  ["delete", "DELETE"],
  ["del", "DELETE"],
  ["head", "HEAD"],
  ["options", "OPTIONS"],
  ["all", ANY_METHOD],
])

/** Each hands the router's routes over as one middleware. */
const GIVES_ROUTES: ReadonlySet<string> = new Set(["routes", "middleware"])
/** Methods that hand back what they are called on and register nothing the scan reads. */
const PASSED_OVER: ReadonlySet<string> = new Set(["param"])

/**
 * The registrations a chain of an app's or a router's methods makes, up to the first call that is
 * none; null where the chain starts from neither one it makes nor a name.
 */
export function readChain(expression: SyntaxNode, scope: NameScope): Chain | null {
  const calls: SyntaxNode[] = []
  let cursor = unwrapValue(expression)
  let start = startOf(cursor, scope)
  while (start === null) {
    const object = cursor.type === "call_expression" ? receiverOf(cursor) : null
    if (object === null) return null
    calls.push(cursor)
    cursor = unwrapValue(object)
    start = startOf(cursor, scope)
  }
  const registrations: Registration[] = []
  let prefix: WrittenPath | undefined
  for (const call of calls.toReversed()) {
    const method = methodOf(call)
    const args = writtenChildren(call.childForFieldName("arguments"))
    if (method === "prefix" && args[0] !== undefined) {
      prefix = pathOf(args[0], scope)
      continue
    }
    if (PASSED_OVER.has(method)) continue
    const made = registrationsOf(method, args, start, scope)
    if (made === null) {
      const gives = GIVES_ROUTES.has(method) && args.length === 0 ? "middleware" : "other"
      return { start, registrations, prefix, gives }
    }
    registrations.push(...made)
  }
  return { start, registrations, prefix, gives: "holder" }
}

/** What the method of a call is called on; null where it calls none. */
function receiverOf(call: SyntaxNode): SyntaxNode | null {
  return memberCalledBy(call)?.childForFieldName("object") ?? null
}

/** The method a call calls, empty where it calls none. */
function methodOf(call: SyntaxNode): string {
  return memberCalledBy(call)?.childForFieldName("property")?.text ?? ""
}

function memberCalledBy(call: SyntaxNode): SyntaxNode | null {
  const callee = calledNode(call)
  const member = callee === null ? null : unwrapValue(callee)
  return member?.type === "member_expression" ? member : null
}

function startOf(node: SyntaxNode, scope: NameScope): ChainStart | null {
  if (node.type === "identifier") return { kind: "named", name: node.text }
  if (node.type !== "new_expression" && node.type !== "call_expression") return null
  const made = node.childForFieldName(node.type === "new_expression" ? "constructor" : "function")
  const role = made === null ? null : scope.names.roleOf(made)
  const args = writtenChildren(node.childForFieldName("arguments"))
  if (made !== null && role === "router") {
    return { kind: "made", holds: "router", how: shownAs(made), prefix: prefixOf(args[0], scope) }
  }
  if (made !== null && role === "app" && node.type === "new_expression") {
    return { kind: "made", holds: "app", how: shownAs(made), prefix: undefined }
  }
  // `websockify(new Koa())` hands back the app it is given.
  if (node.type !== "call_expression" || role !== null) return null
  const [first] = args
  const given = first === undefined ? null : unwrapValue(first)
  return given?.type === "new_expression" ? startOf(given, scope) : null
}

function shownAs(made: SyntaxNode): string {
  const value = unwrapValue(made)
  return loadedModule(value)?.module ?? value.text.replace(/\s+/g, "")
}

/** The `prefix` of the options a router is made with. */
function prefixOf(options: SyntaxNode | undefined, scope: NameScope): WrittenPath | undefined {
  if (options === undefined) return undefined
  const value = unwrapValue(options)
  if (value.type !== "object") return null
  let prefix: WrittenPath | undefined
  for (const entry of writtenChildren(value)) {
    if (entry.type === "spread_element") prefix = null
    if (entry.type === "shorthand_property_identifier" && entry.text === "prefix") {
      prefix = pathOf(entry, scope)
    }
    if (entry.type !== "pair") continue
    const key = entry.childForFieldName("key")
    const name = key === null ? null : propertyKeyName(key)
    // A key the module computes may be the prefix's.
    if (name === null) prefix = null
    if (name !== "prefix") continue
    const written = entry.childForFieldName("value")
    prefix = written === null ? null : pathOf(written, scope)
  }
  return prefix
}

function registrationsOf(
  method: string,
  args: readonly SyntaxNode[],
  start: ChainStart,
  scope: NameScope,
): readonly Registration[] | null {
  const holds = start.kind === "made" ? start.holds : scope.heldBy(start.name)
  const by = `${start.kind === "made" ? start.how : start.name}.${method}`
  if (method === "use") return used(by, args, holds !== "app", scope)
  if (holds === "app") return null
  const answered = ROUTE_METHODS.get(method)
  if (answered !== undefined) return routed(by, [answered], args, scope)
  if (method === "register") return registered(by, args, scope)
  if (method === "redirect") return redirected(by, args, scope)
  return null
}

function routed(
  by: string,
  methods: readonly string[],
  args: readonly SyntaxNode[],
  scope: NameScope,
): readonly Registration[] | null {
  const [path, ...handlers] = isNamedRoute(args, scope) ? args.slice(1) : args
  if (path === undefined || !handlers.some(mayHoldHandler)) return null
  return [{ kind: "route", by, methods, paths: pathsOf(path, scope), handlers }]
}

/** Whether a route is given a name ahead of its path, which only what follows it tells apart. */
function isNamedRoute(args: readonly SyntaxNode[], scope: NameScope): boolean {
  const [first, second] = args.map(unwrapValue)
  if (first === undefined || second === undefined) return false
  if (isPath(second, scope)) return true
  const [name, ...more] = textPieces(first, (each) => scope.textOf(each))
  return args.length > 2 && more.length === 0 && name != null && !OPENS_A_PATH.test(name)
}

// The empty path is a router's own.
const OPENS_A_PATH = /^(?:$|[/*(:{])/

function isPath(value: SyntaxNode, scope: NameScope): boolean {
  if (value.type === "array") {
    const [first] = writtenChildren(value)
    return first !== undefined && isPath(unwrapValue(first), scope)
  }
  if (value.type === "identifier") return scope.heldBy(value.text) === "text"
  return value.type === "regex" || isStringValue(value)
}

function registered(
  by: string,
  args: readonly SyntaxNode[],
  scope: NameScope,
): readonly Registration[] | null {
  const [path, methods, middleware] = args
  if (path === undefined || methods === undefined || middleware === undefined) return null
  const handlers = elementsOf(middleware)
  if (!handlers.some(mayHoldHandler)) return null
  const paths = pathsOf(path, scope)
  return [{ kind: "route", by, methods: methodsOf(methods), paths, handlers }]
}

function methodsOf(written: SyntaxNode): string[] | null {
  const methods = elementsOf(written).map((method) => {
    const [text, ...more] = textPieces(method, () => null)
    return more.length > 0 ? null : (text ?? null)
  })
  const said = methods.filter((method) => method !== null)
  if (said.length < methods.length || said.length === 0) return null
  return said.map((method) => method.toUpperCase())
}

/** A redirect answers any method at the path it leads from, which may be a route's name instead. */
function redirected(
  by: string,
  args: readonly SyntaxNode[],
  scope: NameScope,
): readonly Registration[] | null {
  const [source, destination] = args
  if (source === undefined || destination === undefined) return null
  const from = pathOf(source, scope)
  const paths = [from?.startsWith("/") || from?.startsWith(UNSAID_PATH) ? from : null]
  return [{ kind: "route", by, methods: [ANY_METHOD], paths, handlers: [] }]
}

/** What `use` is given, at the paths it is given it with where what it is called on takes any. */
function used(
  by: string,
  args: readonly SyntaxNode[],
  takesPath: boolean,
  scope: NameScope,
): readonly Registration[] | null {
  const [first] = args
  const isAt = takesPath && first !== undefined && isPath(unwrapValue(first), scope)
  const paths = isAt ? pathsOf(first, scope) : [ROOT]
  const given = isAt ? args.slice(1) : args
  if (given.length === 0) return null
  return registrationsGiven(given, by, paths, scope)
}

/** What one value given to `use` is, at the path the value itself puts it at. */
type Part =
  | RouteRegistration
  | (Pick<UseRegistration, "kind" | "handlers"> & { readonly at: string })
  | (Pick<MountRegistration, "kind" | "target" | "isCertain"> & { readonly at: string })

/** What `by` registers at `paths` of the values it is given. */
export function registrationsGiven(
  given: readonly SyntaxNode[],
  by: string,
  paths: readonly WrittenPath[],
  scope: NameScope,
): Registration[] {
  return partsOf(given, scope, ROOT).map((part) => {
    if (part.kind === "route") return { ...part, paths: part.paths.flatMap(under(paths)) }
    const { at, ...rest } = part
    return { ...rest, by, paths: under(paths)(at) }
  })
}

function under(paths: readonly WrittenPath[]): (path: WrittenPath) => string[] {
  return (path) => paths.map((each) => pathWithin(each ?? UNSAID_PATH, path))
}

/**
 * What a value makes an app or a router run: the routers it serves the routes of, and what it runs
 * ahead of them. A name the module says nothing of may be either, so it is both.
 */
function partsOf(given: readonly SyntaxNode[], scope: NameScope, at: string): Part[] {
  const parts: Part[] = []
  for (const part of given.flatMap((each) => partsOfOne(unwrapValue(each), scope, at))) {
    const before = parts.findLastIndex((each) => each.kind !== "mount" || each.isCertain)
    const last = parts[before]
    if (part.kind === "use" && last?.kind === "use" && last.at === part.at) {
      parts[before] = { ...last, handlers: [...last.handlers, ...part.handlers] }
    } else {
      parts.push(part)
    }
  }
  return parts
}

function partsOfOne(value: SyntaxNode, scope: NameScope, at: string): Part[] {
  if (value.type === "array") return partsOf(writtenChildren(value), scope, at)
  if (value.type === "spread_element") {
    const [spread] = writtenChildren(value)
    const held = spread === undefined ? null : unwrapValue(spread)
    if (held?.type === "array") return partsOf(writtenChildren(held), scope, at)
  }
  const runs: Part = { kind: "use", handlers: [value], at }
  if (value.type === "call_expression") return partsOfCall(value, scope, at) ?? [runs]
  const target = referenceTo(value, scope)
  if (target === null) return [runs]
  const held = target.module === undefined ? scope.heldBy(target.name) : null
  if (held === "middleware") return [{ kind: "mount", target, isCertain: true, at }]
  return held === null ? [runs, { kind: "mount", target, isCertain: false, at }] : [runs]
}

/** Null for a call whose result is one middleware like any other. */
function partsOfCall(call: SyntaxNode, scope: NameScope, at: string): Part[] | null {
  const args = writtenChildren(call.childForFieldName("arguments"))
  const callee = calledNode(call)
  if (callee === null) return null
  switch (scope.names.roleOf(callee)) {
    case "compose":
      return partsOf(args, scope, at)
    case "combine":
      return args.flatMap(elementsOf).flatMap((router) => mountOf(router, scope, at) ?? [])
    case "mount": {
      const [first, second] = args
      if (first === undefined) return null
      return second === undefined
        ? partsMounted(first, scope, at)
        : partsMounted(second, scope, pathWithin(at, pathOf(first, scope)))
    }
    default:
      break
  }
  const maker = unwrapValue(callee)
  if (maker.type === "call_expression") {
    const given = partsOfCall(maker, scope, at) ?? []
    if (given.some((each) => each.kind === "mount" && each.isCertain)) return given
  }
  const receiver = receiverOf(call)
  const method = methodOf(call)
  if (receiver !== null && GIVES_ROUTES.has(method) && args.length === 0) {
    const chain = readChain(receiver, scope)
    if (chain?.start.kind === "made" && chain.start.holds === "router") return partsMade(chain, at)
    const mount = mountOf(receiver, scope, at)
    if (mount !== null) return [mount]
  }
  if (receiver !== null && scope.names.roleOf(receiver) === "route") {
    const answered = ROUTE_METHODS.get(method)
    const [path, ...handlers] = args
    if (answered === undefined || path === undefined) return null
    const paths = pathsOf(path, scope).map((each) => pathWithin(at, each))
    const by = `${dottedName(receiver) ?? ""}.${method}`
    return [{ kind: "route", by, methods: [answered], paths, handlers }]
  }
  const target = referenceTo(callee, scope)
  if (target === null) return null
  const held = target.module === undefined ? scope.heldBy(target.name) : null
  // `combineRouters(users, pets)` gives a function to be called for its middleware.
  if (held === "middleware") return [{ kind: "mount", target, isCertain: true, at }]
  if (held !== null && held !== "function") return null
  return [
    { kind: "use", handlers: [call], at },
    { kind: "mount", target, isCertain: false, at },
  ]
}

/** What a router made where it is mounted registers, which no name reaches. */
function partsMade({ start, registrations, prefix }: Chain, at: string): Part[] {
  const made = start.kind === "made" ? start.prefix : undefined
  const under = prefix === undefined ? made : prefix
  const within = under === undefined ? at : pathWithin(at, under)
  return registrations.flatMap((each): Part[] => {
    const paths = each.paths.map((path) => pathWithin(within, path))
    if (each.kind === "route") return [{ ...each, paths }]
    const { by: _by, paths: _paths, ...part } = each
    return paths.map((path) => ({ ...part, at: path }))
  })
}

/** What `koa-mount` serves: an app by its name, or a middleware as `use` is given one. */
function partsMounted(given: SyntaxNode, scope: NameScope, at: string): Part[] {
  const value = unwrapValue(given)
  const parts = partsOfOne(value, scope, at)
  const held = value.type === "identifier" ? scope.heldBy(value.text) : null
  if (held === "app") {
    const mount = mountOf(value, scope, at)
    return mount === null ? parts : [mount]
  }
  return parts
}

function mountOf(router: SyntaxNode, scope: NameScope, at: string): Part | null {
  const target = referenceTo(unwrapValue(router), scope)
  return target === null ? null : { kind: "mount", target, isCertain: true, at }
}

/** What a value is reached by: its name, or the module it is loaded from in place. */
export function referenceTo(value: SyntaxNode, scope: NameScope): Reference | null {
  const loaded = loadedModule(value)
  if (loaded !== null) return loaded
  // A router a function gives is the function's to say the routes of.
  const named = value.type === "call_expression" ? calledNode(value) : value
  if (named === null) return null
  if (named !== value) return referenceTo(unwrapValue(named), scope)
  const [reference] = referenceCalls([named])
  if (reference === undefined) return null
  const [head = "", ...members] = reference.target.split(".")
  return { name: [scope.namedFor(head), ...members].join(".") }
}

export function pathOf(written: SyntaxNode, scope: NameScope): WrittenPath {
  if (unwrapValue(written).type === "regex") return null
  return pathText(written, (name) => scope.textOf(name), UNKNOWN_PREFIX)
}

// `pathText` leads what follows with it, slash and all.
const UNKNOWN_PREFIX = "*"

function pathsOf(written: SyntaxNode, scope: NameScope): WrittenPath[] {
  return elementsOf(written).map((path) => pathOf(path, scope))
}

/** What an array lists, or the one value written in place of it. */
function elementsOf(written: SyntaxNode): SyntaxNode[] {
  const value = unwrapValue(written)
  return value.type === "array" ? writtenChildren(value) : [value]
}
