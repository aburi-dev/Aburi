import {
  type CalleeName,
  calledNode,
  calleeName,
  chainCalls,
  isHandlerShaped,
  middlewareNames,
  optionsName,
  type SyntaxNode,
  unwrapValue,
  walkReceiverChain,
  writtenChildren,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import type { FastifyImports } from "./imports"
import { wrapperOf } from "./instances"
import {
  argumentsOf,
  firstParameter,
  flattened,
  isInlineFunction,
  type ObjectEntries,
  objectEntries,
  spelledPath,
  staticValue,
} from "./syntax"

/** The shorthand methods Fastify routes by; `query` is left out, a name too many clients share. */
export const FASTIFY_ROUTE_METHODS: ReadonlySet<string> = new Set([
  "get",
  "head",
  "post",
  "put",
  "delete",
  "options",
  "patch",
  "all",
])

/** The hooks Fastify runs ahead of a route's handler, in the order it runs them. */
export const MIDDLEWARE_HOOKS: readonly string[] = [
  "onRequest",
  "preParsing",
  "preValidation",
  "preHandler",
]

/** Every hook Fastify runs for a request a route answers, ahead of its handler or after it. */
export const REQUEST_HOOKS: ReadonlySet<string> = new Set([
  ...MIDDLEWARE_HOOKS,
  "preSerialization",
  "onSend",
  "onResponse",
  "onTimeout",
  "onError",
  "onRequestAbort",
])

/** Each hook's handlers by its name, in the order they run. */
export type HookTable = ReadonlyMap<string, readonly SyntaxNode[]>

export interface RouteReading {
  /** Lower-case, as the shorthand spells them. */
  readonly methods: readonly string[]
  readonly path: string
  /** What the route's options hand each hook. */
  readonly hooks: HookTable
  /** What its options may add that is not read: a spread, a computed key, options held in a name. */
  readonly unread: readonly string[]
  /** What else the route's options hand Fastify to call: its own error handler. */
  readonly others: readonly SyntaxNode[]
  readonly handler: SyntaxNode
  /** The parts of the request and reply its options validate, sorted; null where it writes no schema. */
  readonly schema: readonly string[] | null
}

/** The function a `register` hands Fastify, where the file writes it. */
export interface PluginBody {
  readonly fn: SyntaxNode
  /** The name the function takes its instance under. */
  readonly instance: string
  /** The name the module declares it under; null for one written in place or inside a function. */
  readonly name: string | null
  /** What the names around the function bind. */
  readonly names: Names
}

/** A function a `register` may hand Fastify by the name it is declared under. */
export interface LocalPlugin extends PluginBody {
  /** Declared through `fastify-plugin`, which runs it in its parent's context. */
  readonly sharesContext: boolean
}

/** What the names a registration is written among bind, the innermost function's first. */
export interface Names {
  readonly imports: FastifyImports
  pluginOf(name: string): LocalPlugin | undefined
  /** The text of a `const` bound to a string, with `<computed>` for what the file does not spell. */
  stringOf(name: string): string | undefined
  /** Whether a function around the registration binds the name, which then reaches no Symbol. */
  isLocal(name: string): boolean
}

interface Written {
  readonly call: SyntaxNode
  readonly callee: CalleeName
}

export type Registration = Written &
  (
    | {
        readonly kind: "route"
        readonly route: RouteReading
        /** Written with a shorthand method, whose name and path name the registration. */
        readonly shorthand: boolean
      }
    | { readonly kind: "not-found-handler"; readonly route: RouteReading }
    | { readonly kind: "hook"; readonly hook: string; readonly handlers: readonly SyntaxNode[] }
    | { readonly kind: "error-handler"; readonly handlers: readonly SyntaxNode[] }
    | {
        readonly kind: "register"
        /** The plugin, read through the wrapper `fastify-plugin` exports. */
        readonly plugin: SyntaxNode
        /** Null where the options write none; `<computed>` where they may and do not say. */
        readonly prefix: string | null
        /** What else the options hand the plugin; null where that is nothing. */
        readonly options: string | null
        /** Run in its parent's context, as `fastify-plugin` runs one. */
        readonly wrapped: boolean
        readonly body: PluginBody | null
        /** Handed the instance by a call the source writes, `routes(app)`, rather than by Fastify. */
        readonly called: boolean
      }
  )

export type RegisterRegistration = Extract<Registration, { kind: "register" }>

/** The name a statement's chain starts from, or null where it starts from no name. */
export function chainRoot(call: SyntaxNode): string | null {
  const { root } = walkReceiverChain(call)
  return root.type === "identifier" && root.text.length > 0 ? root.text : null
}

/** What a statement's chain registers on `instance`, in the order it registers it. */
export function registrationsOn(call: SyntaxNode, instance: string, names: Names): Registration[] {
  if (chainRoot(call) !== instance) return []
  return chainCalls(call)
    .toReversed()
    .flatMap((step) => {
      const registration = registrationOf(step, names)
      return registration === null ? [] : [registration]
    })
}

// A step's receiver is the instance, or what an earlier step hands back; `app.redis.get(key, fn)`
// calls what a decorator holds.
const RECEIVER_TYPES: ReadonlySet<string> = new Set(["identifier", "call_expression"])

function registrationOf(call: SyntaxNode, names: Names): Registration | null {
  const written = calledNode(call)
  const member = written === null ? null : unwrapValue(written)
  const receiver = member?.type === "member_expression" ? member.childForFieldName("object") : null
  if (receiver === null || receiver === undefined) return null
  if (!RECEIVER_TYPES.has(unwrapValue(receiver).type)) return null
  const callee = calleeName(call)
  if (callee === null) return null
  const args = argumentsOf(call)
  const at = { call, callee }
  if (FASTIFY_ROUTE_METHODS.has(callee.leaf)) {
    const route = shorthandRoute(callee.leaf, args, names)
    return route === null ? null : { ...at, kind: "route", route, shorthand: true }
  }
  switch (callee.leaf) {
    case "route": {
      const route = routeOptions(args, names)
      return route === null ? null : { ...at, kind: "route", route, shorthand: false }
    }
    case "addHook": {
      const [name, handler] = args
      if (name === undefined || handler === undefined) return null
      return { ...at, kind: "hook", hook: staticValue(name), handlers: flattened(handler) }
    }
    case "register":
      return registerOf(at, args, names)
    case "setErrorHandler": {
      const [handler] = args
      return handler === undefined ? null : { ...at, kind: "error-handler", handlers: [handler] }
    }
    case "setNotFoundHandler": {
      const route = notFoundRoute(args)
      return route === null ? null : { ...at, kind: "not-found-handler", route }
    }
    default:
      return null
  }
}

// Fastify takes one function as a route's handler, never an array of them.
const ONE_HANDLER = { flattensArrays: false }

// A shorthand method's name is shared vocabulary (`cache.get("/key", fallback)`): a handler after
// the path, or options that carry one, is what makes the call a route.
function shorthandRoute(
  method: string,
  args: readonly SyntaxNode[],
  names: Names,
): RouteReading | null {
  const [path, second, third] = args
  if (path === undefined || second === undefined) return null
  const written = objectEntries(second)
  // `(path, options, handler)`, `(path, options)` with the handler among the options, or
  // `(path, handler)`.
  const inOptions = third === undefined ? written?.entries.get("handler") : undefined
  const handler = third ?? inOptions ?? second
  if (!isHandlerShaped(handler, ONE_HANDLER)) return null
  const options =
    third !== undefined
      ? optionsOf(written, written === null ? second : null)
      : optionsOf(inOptions === undefined ? null : written, null)
  return { ...options, methods: [method], path: spelledPath(path, names.stringOf), handler }
}

function routeOptions(args: readonly SyntaxNode[], names: Names): RouteReading | null {
  const [only, ...rest] = args
  const options = only === undefined || rest.length > 0 ? null : objectEntries(only)
  if (options === null) return null
  const { entries } = options
  const method = entries.get("method")
  const path = entries.get("url") ?? entries.get("path")
  const handler = entries.get("handler")
  if (method === undefined || path === undefined || handler === undefined) return null
  return {
    ...optionsOf(options, null),
    methods: methodsOf(method, names),
    path: spelledPath(path, names.stringOf),
    handler,
  }
}

function methodsOf(node: SyntaxNode, names: Names): string[] {
  const value = unwrapValue(node)
  const methods = value.type === "array" ? flattened(value) : [value]
  return methods.map((method) => {
    const name = spelledPath(method, names.stringOf)
    return name.includes(COMPUTED_TARGET_SEGMENT) ? COMPUTED_TARGET_SEGMENT : name.toLowerCase()
  })
}

/** `setNotFoundHandler([options,] handler)`, read as the route it answers unmatched requests with. */
function notFoundRoute(args: readonly SyntaxNode[]): RouteReading | null {
  const [first, second] = args
  if (first === undefined) return null
  const written = second === undefined ? null : objectEntries(first)
  const held = second !== undefined && written === null ? first : null
  return { ...optionsOf(written, held), methods: [], path: "", handler: second ?? first }
}

// The parts Fastify validates a request by and serializes a reply by; anything else in a schema,
// such as what `@fastify/swagger` documents, is no part of the route's contract.
const SCHEMA_PARTS: ReadonlySet<string> = new Set([
  "body",
  "querystring",
  "query",
  "params",
  "headers",
  "response",
])

/** What a route's options hand Fastify: `held` is options held in a name, which are not read. */
function optionsOf(
  options: ObjectEntries | null,
  held: SyntaxNode | null,
): Pick<RouteReading, "hooks" | "unread" | "others" | "schema"> {
  const hooks = new Map<string, SyntaxNode[]>()
  const others: SyntaxNode[] = []
  let schema: string[] | null = null
  for (const [key, value] of options?.entries ?? []) {
    if (REQUEST_HOOKS.has(key)) hooks.set(key, flattened(value))
    else if (key === "errorHandler") others.push(value)
    else if (key === "schema") schema = schemaParts(value)
  }
  const unread = [
    ...(held === null ? [] : [spreadMark(held)]),
    ...(options?.unread ?? []).map((entry) =>
      entry.type === "spread_element"
        ? spreadMark(writtenChildren(entry)[0] ?? null)
        : COMPUTED_TARGET_SEGMENT,
    ),
  ]
  return { hooks, unread, others, schema }
}

function schemaParts(node: SyntaxNode): string[] {
  const read = objectEntries(node)
  if (read === null) return []
  const parts = [...read.entries.keys()].filter((key) => SCHEMA_PARTS.has(key))
  return [...parts, ...(read.unread.length > 0 ? [COMPUTED_TARGET_SEGMENT] : [])].sort()
}

/** `...name` for what a spread, or options held in a name, may hand Fastify. */
function spreadMark(node: SyntaxNode | null): string {
  const [name] = node === null ? [] : middlewareNames([node])
  return `...${name ?? COMPUTED_TARGET_SEGMENT}`
}

function registerOf(
  at: Written,
  args: readonly SyntaxNode[],
  names: Names,
): RegisterRegistration | null {
  const [handed, options] = args
  if (handed === undefined) return null
  const wrapper = wrapperOf(handed, names.imports)
  const plugin = wrapper?.plugin ?? handed
  const fn = unwrapValue(plugin)
  const local = fn.type === "identifier" ? names.pluginOf(fn.text) : undefined
  return {
    ...at,
    kind: "register",
    plugin,
    prefix: options === undefined ? null : prefixOf(options, names),
    options: options === undefined ? null : optionsName(options, "prefix"),
    wrapped: wrapper?.sharesContext ?? local?.sharesContext ?? false,
    body: local ?? bodyWritten(fn, names),
    called: false,
  }
}

/**
 * `routes(app)`: a function called with one of `instances` first, which registers on it as a plugin
 * run in the instance's own context does.
 */
export function handedOn(
  call: SyntaxNode,
  instances: ReadonlySet<string>,
  names: Names,
): (RegisterRegistration & { readonly instance: string }) | null {
  const callee = calleeName(call)
  const plugin = calledNode(call)
  const [first] = argumentsOf(call)
  const handed = first === undefined ? null : unwrapValue(first)
  if (callee === null || plugin === null || handed?.type !== "identifier") return null
  if (!instances.has(handed.text)) return null
  const fn = unwrapValue(plugin)
  const local = fn.type === "identifier" ? names.pluginOf(fn.text) : undefined
  return {
    call,
    callee,
    instance: handed.text,
    kind: "register",
    plugin,
    prefix: null,
    options: null,
    wrapped: true,
    body: local ?? null,
    called: true,
  }
}

/** A function no Symbol is made of, as a plugin; null for one that takes its instance under no name. */
export function bodyWritten(
  fn: SyntaxNode,
  names: Names,
): (PluginBody & { readonly name: null }) | null {
  const isFunction = isInlineFunction(fn) || fn.type === "function_declaration"
  const instance = isFunction ? firstParameter(fn) : null
  return instance === null ? null : { fn, instance: instance.name, name: null, names }
}

function prefixOf(options: SyntaxNode, names: Names): string | null {
  const read = objectEntries(options)
  if (read === null) return COMPUTED_TARGET_SEGMENT
  const prefix = read.entries.get("prefix")
  if (prefix !== undefined) return spelledPath(prefix, names.stringOf)
  return read.unread.length === 0 ? null : COMPUTED_TARGET_SEGMENT
}
