import {
  type CalleeName,
  calleeName,
  chainCalls,
  type SyntaxNode,
  unwrapValue,
  walkReceiverChain,
} from "@aburi/core"
import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import type { FastifyImports } from "./imports"
import { isWrapperCall } from "./instances"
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
  /** What else the route's options hand Fastify to call: its own error handler. */
  readonly others: readonly SyntaxNode[]
  readonly handler: SyntaxNode | null
  /** The parts of the request and reply its options validate, sorted; null where it writes no schema. */
  readonly schema: readonly string[] | null
}

/** A plugin handed to `register` as a function written in place. */
export interface InlinePlugin {
  readonly fn: SyntaxNode
  /** The name the function takes its instance under. */
  readonly instance: string
}

interface Written {
  readonly call: SyntaxNode
  readonly callee: CalleeName
}

export type Registration = Written &
  (
    | { readonly kind: "route"; readonly route: RouteReading }
    | { readonly kind: "not-found-handler"; readonly route: RouteReading }
    | { readonly kind: "hook"; readonly hook: string; readonly handlers: readonly SyntaxNode[] }
    | { readonly kind: "error-handler"; readonly handlers: readonly SyntaxNode[] }
    | {
        readonly kind: "register"
        /** The plugin, read through the wrapper `fastify-plugin` exports. */
        readonly plugin: SyntaxNode
        /** Null where the options write none; `<computed>` where they may and do not say. */
        readonly prefix: string | null
        /** Handed through `fastify-plugin`, which runs the plugin in its parent's context. */
        readonly wrapped: boolean
        readonly inline: InlinePlugin | null
      }
  )

/** The name a statement's chain starts from, or null where it starts from no name. */
export function chainRoot(call: SyntaxNode): string | null {
  const { root } = walkReceiverChain(call)
  return root.type === "identifier" && root.text.length > 0 ? root.text : null
}

/** What a statement's chain registers on `instance`, in the order it registers it. */
export function registrationsOn(
  call: SyntaxNode,
  instance: string,
  imports: FastifyImports,
): Registration[] {
  if (chainRoot(call) !== instance) return []
  return chainCalls(call)
    .toReversed()
    .flatMap((step) => {
      const registration = registrationOf(step, imports)
      return registration === null ? [] : [registration]
    })
}

function registrationOf(call: SyntaxNode, imports: FastifyImports): Registration | null {
  const written = call.childForFieldName("function")
  if (written === null || unwrapValue(written).type !== "member_expression") return null
  const callee = calleeName(call)
  if (callee === null) return null
  const args = argumentsOf(call)
  const at = { call, callee }
  if (FASTIFY_ROUTE_METHODS.has(callee.leaf)) {
    const route = shorthandRoute(callee.leaf, args)
    return route === null ? null : { ...at, kind: "route", route }
  }
  switch (callee.leaf) {
    case "route": {
      const route = routeOptions(args)
      return route === null ? null : { ...at, kind: "route", route }
    }
    case "addHook": {
      const [name, handler] = args
      if (name === undefined || handler === undefined) return null
      return { ...at, kind: "hook", hook: staticValue(name), handlers: flattened(handler) }
    }
    case "register":
      return registerOf(at, args, imports)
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

const HANDLER_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "identifier",
  "member_expression",
  "call_expression",
])

// A shorthand method's name is shared vocabulary (`cache.get("/key", fallback)`): a handler after
// the path, or options that carry one, is what makes the call a route.
function shorthandRoute(method: string, args: readonly SyntaxNode[]): RouteReading | null {
  const [path, second, third] = args
  if (path === undefined || second === undefined) return null
  const written = objectEntries(second)
  // `(path, options, handler)`, `(path, options)` with the handler among the options, or
  // `(path, handler)`; options held in a name are not read.
  const inOptions = third === undefined ? written?.entries.get("handler") : undefined
  const options = third !== undefined || inOptions !== undefined ? written : null
  const handler = third ?? inOptions ?? second
  if (!HANDLER_TYPES.has(unwrapValue(handler).type)) return null
  return { ...optionsOf(options), methods: [method], path: staticValue(path), handler }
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
    ...optionsOf(options),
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
  const options = second === undefined ? null : objectEntries(first)
  return {
    ...optionsOf(options),
    methods: [],
    path: "",
    handler: second ?? first,
  }
}

function optionsOf(
  options: ObjectEntries | null,
): Pick<RouteReading, "hooks" | "others" | "schema"> {
  const hooks = new Map<string, SyntaxNode[]>()
  const others: SyntaxNode[] = []
  let schema: string[] | null = null
  for (const [key, value] of options?.entries ?? []) {
    if (REQUEST_HOOKS.has(key)) hooks.set(key, flattened(value))
    else if (key === "errorHandler") others.push(value)
    else if (key === "schema") schema = [...(objectEntries(value)?.entries.keys() ?? [])].sort()
  }
  return { hooks, others, schema }
}

function registerOf(
  at: Written,
  args: readonly SyntaxNode[],
  imports: FastifyImports,
): Registration | null {
  const [handed, options] = args
  if (handed === undefined) return null
  const value = unwrapValue(handed)
  const wrapped = value.type === "call_expression" && isWrapperCall(value, imports)
  const plugin = wrapped ? (argumentsOf(value)[0] ?? value) : value
  const fn = unwrapValue(plugin)
  const instance = isInlineFunction(fn) ? firstParameter(fn) : null
  return {
    ...at,
    kind: "register",
    plugin,
    prefix: options === undefined ? null : prefixOf(options),
    wrapped,
    inline: instance === null ? null : { fn, instance: instance.name },
  }
}

function prefixOf(options: SyntaxNode): string | null {
  const read = objectEntries(options)
  if (read === null) return COMPUTED_TARGET_SEGMENT
  const prefix = read.entries.get("prefix")
  if (prefix !== undefined) return staticValue(prefix)
  return read.complete ? null : COMPUTED_TARGET_SEGMENT
}
