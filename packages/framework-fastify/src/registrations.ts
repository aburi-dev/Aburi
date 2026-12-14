import {
  type CalleeName,
  calleeName,
  chainCalls,
  isHandlerShaped,
  middlewareNames,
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

/** A function the module declares at its top level, which a `register` may hand Fastify by name. */
export interface LocalPlugin {
  readonly name: string
  readonly fn: SyntaxNode
  /** The name the function takes its instance under. */
  readonly instance: string
  /** Declared through `fastify-plugin`, which runs it in its parent's context. */
  readonly sharesContext: boolean
}

/** What a file's registrations are read against: its imports and the plugins it declares. */
export interface FastifyFile {
  readonly imports: FastifyImports
  readonly plugins: ReadonlyMap<string, LocalPlugin>
}

/** The function a `register` hands Fastify, where the file writes it. */
export interface PluginBody {
  readonly fn: SyntaxNode
  readonly instance: string
  /** The name the module declares it under; null for one written in place. */
  readonly name: string | null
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
        /** Run in its parent's context, as `fastify-plugin` runs one. */
        readonly wrapped: boolean
        readonly body: PluginBody | null
      }
  )

export type RegisterRegistration = Extract<Registration, { kind: "register" }>

/** The name a statement's chain starts from, or null where it starts from no name. */
export function chainRoot(call: SyntaxNode): string | null {
  const { root } = walkReceiverChain(call)
  return root.type === "identifier" && root.text.length > 0 ? root.text : null
}

/** What a statement's chain registers on `instance`, in the order it registers it. */
export function registrationsOn(
  call: SyntaxNode,
  instance: string,
  file: FastifyFile,
): Registration[] {
  if (chainRoot(call) !== instance) return []
  return chainCalls(call)
    .toReversed()
    .flatMap((step) => {
      const registration = registrationOf(step, file)
      return registration === null ? [] : [registration]
    })
}

// A step's receiver is the instance, or what an earlier step hands back; `app.redis.get(key, fn)`
// calls what a decorator holds.
const RECEIVER_TYPES: ReadonlySet<string> = new Set(["identifier", "call_expression"])

function registrationOf(call: SyntaxNode, file: FastifyFile): Registration | null {
  const written = call.childForFieldName("function")
  const member = written === null ? null : unwrapValue(written)
  const receiver = member?.type === "member_expression" ? member.childForFieldName("object") : null
  if (receiver === null || receiver === undefined) return null
  if (!RECEIVER_TYPES.has(unwrapValue(receiver).type)) return null
  const callee = calleeName(call)
  if (callee === null) return null
  const args = argumentsOf(call)
  const at = { call, callee }
  if (FASTIFY_ROUTE_METHODS.has(callee.leaf)) {
    const route = shorthandRoute(callee.leaf, args)
    return route === null ? null : { ...at, kind: "route", route, shorthand: true }
  }
  switch (callee.leaf) {
    case "route": {
      const route = routeOptions(args)
      return route === null ? null : { ...at, kind: "route", route, shorthand: false }
    }
    case "addHook": {
      const [name, handler] = args
      if (name === undefined || handler === undefined) return null
      return { ...at, kind: "hook", hook: staticValue(name), handlers: flattened(handler) }
    }
    case "register":
      return registerOf(at, args, file)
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
function shorthandRoute(method: string, args: readonly SyntaxNode[]): RouteReading | null {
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
  return { ...options, methods: [method], path: staticValue(path), handler }
}

function routeOptions(args: readonly SyntaxNode[]): RouteReading | null {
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
    methods: methodsOf(method),
    path: staticValue(path),
    handler,
  }
}

function methodsOf(node: SyntaxNode): string[] {
  const value = unwrapValue(node)
  const methods = value.type === "array" ? flattened(value) : [value]
  return methods.map((method) => {
    const name = staticValue(method)
    return name === COMPUTED_TARGET_SEGMENT ? name : name.toLowerCase()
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
  file: FastifyFile,
): Registration | null {
  const [handed, options] = args
  if (handed === undefined) return null
  const wrapper = wrapperOf(handed, file.imports)
  const plugin = wrapper?.plugin ?? handed
  const fn = unwrapValue(plugin)
  const local = fn.type === "identifier" ? file.plugins.get(fn.text) : undefined
  return {
    ...at,
    kind: "register",
    plugin,
    prefix: options === undefined ? null : prefixOf(options),
    wrapped: wrapper?.sharesContext ?? local?.sharesContext ?? false,
    body: local === undefined ? inPlace(fn) : local,
  }
}

function inPlace(fn: SyntaxNode): PluginBody | null {
  const instance = isInlineFunction(fn) ? firstParameter(fn) : null
  return instance === null ? null : { fn, instance: instance.name, name: null }
}

function prefixOf(options: SyntaxNode): string | null {
  const read = objectEntries(options)
  if (read === null) return COMPUTED_TARGET_SEGMENT
  const prefix = read.entries.get("prefix")
  if (prefix !== undefined) return staticValue(prefix)
  return read.unread.length === 0 ? null : COMPUTED_TARGET_SEGMENT
}
