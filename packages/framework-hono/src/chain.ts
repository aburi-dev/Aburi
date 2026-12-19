import {
  type CalleeName,
  calleeName,
  decodeStringLiteral,
  isHandlerShaped,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { HonoImports } from "./imports"
import type { WrittenPath } from "./paths"

/** What a chain of calls starts from: an app it makes, or a name. */
export type ChainStart =
  | { readonly kind: "made"; readonly how: string }
  | { readonly kind: "named"; readonly name: string }

interface StepOf<K extends string> {
  readonly kind: K
  readonly call: SyntaxNode
  readonly callee: CalleeName
}

export interface RouteStep extends StepOf<"route"> {
  /** Upper-case, `*` for `all`; `null` where the module computes them. */
  readonly methods: readonly string[] | null
  /** Each path's pieces, the base paths ahead of it first; `null` where the module does not say it. */
  readonly at: readonly (readonly WrittenPath[])[] | null
  /** What it hands Hono to run, the path and methods left out. */
  readonly handlers: readonly SyntaxNode[]
}

export interface UseStep extends StepOf<"use"> {
  readonly handlers: readonly SyntaxNode[]
}

export interface MountStep extends StepOf<"mount"> {
  readonly at: readonly WrittenPath[]
  readonly app: SyntaxNode
}

export interface HandlerStep extends StepOf<"error-handler" | "not-found-handler"> {
  readonly handlers: readonly SyntaxNode[]
}

export interface BasePathStep extends StepOf<"base-path"> {
  readonly path: WrittenPath
}

export type Step = RouteStep | UseStep | MountStep | HandlerStep | BasePathStep

export interface Chain {
  readonly start: ChainStart
  /** In the order they are written, each the app the one before it hands back. */
  readonly steps: readonly Step[]
  /** The base paths the app the chain ends on serves its routes under, the start's included. */
  readonly basePaths: readonly WrittenPath[]
}

/** What the module binds that a chain reads its start and its paths through. */
export interface ChainScope {
  readonly imports: HonoImports
  /** Bound by `const` to a string: its text where the literal writes it whole, else `null`. */
  readonly strings: ReadonlyMap<string, WrittenPath>
  /** Bound to a factory `createFactory()` makes. */
  readonly factories: ReadonlySet<string>
  /** The base paths the app a name is bound to serves under, where the module says. */
  basePathsOf(name: string): readonly WrittenPath[]
}

export const ROUTE_METHODS: ReadonlySet<string> = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "all",
])

const ALL_METHODS = "all"
const ANY_METHOD = "*"
const ROUTE_ON_METHODS = "on"
const USE = "use"
const MOUNT = "route"
const BASE_PATH = "basePath"
const ON_ERROR = "onError"
const NOT_FOUND = "notFound"
const CREATE_APP = "createApp"
/** Where Hono serves what `use` is handed with no path, and the path a new app starts from. */
const EVERY_PATH = "*"
const ROOT_PATH = "/"

/**
 * The registrations a chain of Hono's methods makes, read as Hono reads them, or `null` where a
 * step is no call Hono's app answers with itself or another app.
 */
export function readChain(node: SyntaxNode, scope: ChainScope): Chain | null {
  const calls: SyntaxNode[] = []
  let cursor = unwrapValue(node)
  while (cursor.type === "call_expression" && !makesAppFromFactory(cursor, scope)) {
    const callee = cursor.childForFieldName("function")
    const member = callee === null ? null : unwrapValue(callee)
    const object = member?.type === "member_expression" ? member.childForFieldName("object") : null
    if (object === null || object === undefined) return null
    calls.push(cursor)
    cursor = unwrapValue(object)
  }
  const start = startOf(cursor, scope)
  if (start === null) return null
  const reader = new StepReader(start, scope)
  for (const call of calls.toReversed()) {
    if (!reader.read(call)) return null
  }
  return { start, steps: reader.steps, basePaths: reader.basePaths }
}

function startOf(node: SyntaxNode, scope: ChainScope): ChainStart | null {
  if (node.type === "identifier") return { kind: "named", name: node.text }
  if (node.type === "new_expression") {
    const appClass = node.childForFieldName("constructor")
    const name = appClass === null ? null : dottedName(unwrapValue(appClass))
    return name !== null && scope.imports.appClasses.has(name) ? { kind: "made", how: name } : null
  }
  if (node.type === "call_expression" && makesAppFromFactory(node, scope)) {
    return { kind: "made", how: calleeName(node)?.name ?? CREATE_APP }
  }
  return null
}

function makesAppFromFactory(call: SyntaxNode, scope: ChainScope): boolean {
  const callee = call.childForFieldName("function")
  const member = callee === null ? null : unwrapValue(callee)
  if (member?.type !== "member_expression") return false
  if (member.childForFieldName("property")?.text !== CREATE_APP) return false
  const object = member.childForFieldName("object")
  return object !== null && isFactory(unwrapValue(object), scope)
}

/** A name the module binds to a factory, or a call that makes one in place. */
export function isFactory(node: SyntaxNode, scope: ChainScope): boolean {
  if (node.type === "identifier") return scope.factories.has(node.text)
  if (node.type !== "call_expression") return false
  const callee = node.childForFieldName("function")
  const name = callee === null ? null : dottedName(unwrapValue(callee))
  return name !== null && scope.imports.factoryMakers.has(name)
}

/** An identifier, or a member of one, as an import binds a namespace's member. */
export function dottedName(node: SyntaxNode): string | null {
  if (node.type === "identifier") return node.text
  if (node.type !== "member_expression") return null
  const object = node.childForFieldName("object")
  const property = node.childForFieldName("property")?.text
  if (object === null || unwrapValue(object).type !== "identifier" || property === undefined) {
    return null
  }
  return `${unwrapValue(object).text}.${property}`
}

class StepReader {
  readonly steps: Step[] = []
  basePaths: readonly WrittenPath[]
  /** Hono's path for a registration handed none: the last one written, `undefined` where unsaid. */
  private current: WrittenPath | undefined

  constructor(
    start: ChainStart,
    private readonly scope: ChainScope,
  ) {
    this.basePaths = start.kind === "made" ? [] : scope.basePathsOf(start.name)
    this.current = start.kind === "made" ? ROOT_PATH : undefined
  }

  read(call: SyntaxNode): boolean {
    const callee = calleeName(call)
    if (callee === null) return false
    const args = writtenChildren(call.childForFieldName("arguments"))
    if (ROUTE_METHODS.has(callee.leaf)) return this.readRoute(call, callee, args)
    switch (callee.leaf) {
      case ROUTE_ON_METHODS:
        return this.readOn(call, callee, args)
      case USE:
        return this.readUse(call, callee, args)
      case MOUNT:
        return this.readMount(call, callee, args)
      case BASE_PATH:
        return this.readBasePath(call, callee, args)
      case ON_ERROR:
        return this.readHandler("error-handler", call, callee, args)
      case NOT_FOUND:
        return this.readHandler("not-found-handler", call, callee, args)
      default:
        return false
    }
  }

  private readRoute(call: SyntaxNode, callee: CalleeName, args: readonly SyntaxNode[]): boolean {
    const lead = leadOf(args, this.scope)
    const handlers = lead === undefined ? args : args.slice(1)
    if (!hasHandler(handlers)) return false
    if (lead !== undefined) this.current = lead
    const method = callee.leaf === ALL_METHODS ? ANY_METHOD : callee.leaf.toUpperCase()
    const at = this.current === undefined ? null : [this.under(this.current)]
    this.steps.push({ kind: "route", call, callee, methods: [method], at, handlers })
    return true
  }

  private readOn(call: SyntaxNode, callee: CalleeName, args: readonly SyntaxNode[]): boolean {
    const [methods, paths, ...handlers] = args
    if (methods === undefined || paths === undefined || !hasHandler(handlers)) return false
    const written = writtenPaths(paths, this.scope)
    this.current = written.at(-1)
    this.steps.push({
      kind: "route",
      call,
      callee,
      methods: writtenMethods(methods),
      at: written.map((path) => this.under(path)),
      handlers,
    })
    return true
  }

  private readUse(call: SyntaxNode, callee: CalleeName, args: readonly SyntaxNode[]): boolean {
    const lead = leadOf(args, this.scope)
    const handlers = lead === undefined ? args : args.slice(1)
    if (!hasHandler(handlers)) return false
    this.current = lead === undefined ? EVERY_PATH : lead
    this.steps.push({ kind: "use", call, callee, handlers })
    return true
  }

  private readMount(call: SyntaxNode, callee: CalleeName, args: readonly SyntaxNode[]): boolean {
    const [path, app] = args
    if (path === undefined || app === undefined || args.length > 2) return false
    this.steps.push({ kind: "mount", call, callee, at: this.under(pathOf(path, this.scope)), app })
    return true
  }

  private readBasePath(call: SyntaxNode, callee: CalleeName, args: readonly SyntaxNode[]): boolean {
    const [path] = args
    if (path === undefined || args.length > 1) return false
    const written = pathOf(path, this.scope)
    this.basePaths = [...this.basePaths, written]
    // `basePath` hands back a new app, whose path starts where a new app's does.
    this.current = ROOT_PATH
    this.steps.push({ kind: "base-path", call, callee, path: written })
    return true
  }

  private readHandler(
    kind: HandlerStep["kind"],
    call: SyntaxNode,
    callee: CalleeName,
    args: readonly SyntaxNode[],
  ): boolean {
    if (args.length !== 1 || !hasHandler(args)) return false
    this.steps.push({ kind, call, callee, handlers: args })
    return true
  }

  private under(path: WrittenPath): WrittenPath[] {
    return [...this.basePaths, path]
  }
}

function hasHandler(handlers: readonly SyntaxNode[]): boolean {
  return handlers.some((handler) => isHandlerShaped(handler, { flattensArrays: false }))
}

/**
 * The path a registration is handed first, `undefined` where it is handed a handler first. Hono
 * tells the two apart by whether the value is a string; of a name the module binds to no string,
 * the scan cannot say, and reads it as the handler a name more often holds.
 */
function leadOf(args: readonly SyntaxNode[], scope: ChainScope): WrittenPath | undefined {
  const [first] = args
  if (first === undefined) return undefined
  const value = unwrapValue(first)
  if (value.type === "identifier") {
    return scope.strings.has(value.text) ? (scope.strings.get(value.text) ?? null) : undefined
  }
  return isStringValue(value) ? pathOf(value, scope) : undefined
}

export function pathOf(node: SyntaxNode, scope: Pick<ChainScope, "strings">): WrittenPath {
  const value = unwrapValue(node)
  if (value.type === "identifier") return scope.strings.get(value.text) ?? null
  if (value.type !== "string" && value.type !== "template_string") return null
  const { value: text, whole } = decodeStringLiteral(value)
  return whole ? text : null
}

export function isStringValue(value: SyntaxNode): boolean {
  if (value.type === "string" || value.type === "template_string") return true
  if (value.type !== "binary_expression") return false
  if (value.childForFieldName("operator")?.type !== "+") return false
  const sides = [value.childForFieldName("left"), value.childForFieldName("right")]
  return sides.some((side) => side !== null && isStringValue(unwrapValue(side)))
}

function writtenPaths(node: SyntaxNode, scope: ChainScope): WrittenPath[] {
  const value = unwrapValue(node)
  if (value.type !== "array") return [pathOf(value, scope)]
  return writtenChildren(value).map((entry) => pathOf(entry, scope))
}

// Hono upper-cases the methods `on` is handed, as it matches them against the request's.
function writtenMethods(node: SyntaxNode): string[] | null {
  const value = unwrapValue(node)
  const entries = value.type === "array" ? writtenChildren(value) : [value]
  const methods: string[] = []
  for (const entry of entries) {
    const method = unwrapValue(entry)
    if (method.type !== "string" && method.type !== "template_string") return null
    const { value: text, whole } = decodeStringLiteral(method)
    if (!whole) return null
    methods.push(text.toUpperCase())
  }
  return methods.length === 0 ? null : methods
}
