import { type Descent, descend, resultOf, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import {
  argumentsOf,
  type Binding,
  bindingOf,
  calledFunction,
  embeddedTypesOf,
  expressionsOf,
  importedCalleeOf,
  isRecordedCall,
  lookupName,
  type NamedFunction,
  namedTypeOf,
  readCallee,
  scopesOf,
  typeOf,
} from "@aburi/go-support"
import {
  type Ahead,
  joinAhead,
  NOTHING_AHEAD,
  pathUnder,
  throughParentheses,
  walkDescendants,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { ENGINE_MAKERS, GIN_MODULE, ginFunctionOf, ginRoleOf, resultTypesOf } from "./gin"
import { aheadBy, answeringBy, mayBeHandler, methodsNamed } from "./handlers"
import { writtenPath } from "./paths"

/** An engine or a group a function registers on. */
export interface Router {
  /** Whether it is the group the function is handed, which its callers say the path of. */
  readonly isHanded: boolean
  /** What its routes are under, from the root or from the group the function is handed. */
  readonly path: string
  /** Whether it was made by `Group`, so that only its own routes run behind what it is given. */
  readonly isGroup: boolean
  /** Whether nothing but the calls made on it says that it is a router. */
  readonly isGuessed: boolean
}

interface HeldRouter extends Router {
  /** The engine or the group it was made from, itself where the function did not make it. */
  readonly origin: HeldRouter | null
  /** What it runs ahead of the routes it is given next. */
  ahead: Ahead
}

/** What a call registers, in the order the function makes them. */
export type Registration =
  | {
      readonly kind: "route"
      readonly router: Router
      readonly shown: string
      readonly methods: readonly string[]
      /** In the core's grammar; null where the file does not say it, or no path of it can. */
      readonly path: string | null
      readonly ahead: Ahead
      /** What answers it; null where that is the function's own code, or nothing names it. */
      readonly handler: NamedFunction | null
    }
  | { readonly kind: "use"; readonly router: Router; readonly shown: string; readonly ahead: Ahead }
  /** Routers another function is handed, which may register on them. */
  | {
      readonly kind: "handed"
      readonly routers: readonly Router[]
      readonly to: NamedFunction
      readonly ahead: Ahead
    }

export interface RouterReading {
  readonly registered: readonly Registration[]
  /** What the function makes an engine with, `gin.Default`; null where it makes none. */
  readonly makes: string | null
}

const VERBS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "QUERY",
])

/** By method, what follows the path the files are served under: nothing for a single file. */
const STATIC_PATHS: ReadonlyMap<string, string> = new Map([
  ["Static", "/{filepath...}"],
  ["StaticFS", "/{filepath...}"],
  ["StaticFile", ""],
  ["StaticFileFS", ""],
])

/**
 * Reads what a function does with engines and groups, each call in the order it is written, since
 * a group runs what it is given ahead of the routes registered after that alone.
 */
export function readRouters(definition: Node, guesses: boolean): RouterReading {
  const walk = new RouterWalk(definition, guesses)
  const body = definition.childForFieldName("body")
  for (const node of body === null ? [] : walkDescendants(body)) {
    if (isRecordedCall(node)) walk.read(node)
    else if (node.type === "assignment_statement") walk.assign(node)
  }
  return { registered: walk.registered(), makes: walk.makes }
}

/** The engine or the group a package variable holds, by its type or by what it is made with. */
export function routerHeldBy(name: string, spec: Node): RouterRole | null {
  const type = spec.childForFieldName("type")
  if (type !== null) return routerRoleOf(type)
  const value = bindingOf({ where: "file", declarations: [spec] }, name)?.value ?? null
  const router = value === null ? null : new RouterWalk(null, false).routerAt(value)
  return router === null ? null : router.isGroup ? "group" : "engine"
}

type RouterRole = "engine" | "group"

function routerRoleOf(type: Node): RouterRole | null {
  const role = ginRoleOf(type)
  return role === "engine" || role === "group" ? role : null
}

/** What a value registers as: the router its type is, or the one a struct of that type embeds. */
function registersAs(type: Node): RouterRole | null {
  for (const each of [type, ...embeddedTypesOf(type)]) {
    const role = routerRoleOf(each)
    if (role !== null) return role
  }
  return null
}

class RouterWalk {
  makes: string | null = null
  /** The function whose parameters are the groups its callers hand it. */
  readonly #definition: Node | null
  readonly #guesses: boolean
  readonly #registered: Registration[] = []
  /** The routers routes are registered on, themselves or by a group made from them. */
  readonly #routed = new Set<Router>()
  readonly #afterCall = new Map<number, HeldRouter | null>()
  readonly #byName = new Map<Binding | string, HeldRouter | null>()

  constructor(definition: Node | null, guesses: boolean) {
    this.#definition = definition
    this.#guesses = guesses
  }

  read(call: Node): void {
    descend(this.#routerAfter(call))
  }

  assign(assignment: Node): void {
    descend(this.#assigned(assignment))
  }

  routerAt(written: Node): Router | null {
    return descend(this.#routerOf(written))
  }

  /** What was registered, but on a guessed router nothing registers a route on. */
  registered(): Registration[] {
    return this.#registered.filter(
      (each) => each.kind !== "use" || !each.router.isGuessed || this.#routed.has(each.router),
    )
  }

  /** Has the names assigned to hold what they are given, for what is written after. */
  *#assigned(assignment: Node): Descent<void> {
    const given: (HeldRouter | null)[] = []
    for (const value of expressionsOf(assignment.childForFieldName("right"))) {
      given.push(yield* resultOf(this.#routerOf(value)))
    }
    expressionsOf(assignment.childForFieldName("left")).forEach((written, index) => {
      const holder = pointedTo(written)
      const router = routerOnceGiven(holder, given[index] ?? null)
      if (router !== null) this.#byName.set(keyOf(holder), router)
    })
  }

  /** The router an expression is; null for a value that is none. */
  *#routerOf(written: Node): Descent<HeldRouter | null> {
    const node = pointedTo(written)
    if (isRecordedCall(node)) return yield* resultOf(this.#routerAfter(node))
    if (node.type !== "identifier" && node.type !== "selector_expression") return null
    const key = keyOf(node)
    const known = this.#byName.get(key)
    if (known !== undefined) return known
    this.#byName.set(key, null)
    const router = yield* resultOf(this.#routerNamed(node))
    this.#byName.set(key, router)
    return router
  }

  *#routerNamed(node: Node): Descent<HeldRouter | null> {
    const type = typeOf(node)
    if (type !== null) return this.#routerTyped(type, node)
    if (node.type === "selector_expression") return yield* resultOf(this.#routerSelected(node))
    const found = lookupName(scopesOf(node.tree), node, node.text)
    const binding = bindingOf(found, node.text)
    if (binding === null) return found.where === "unbound" ? this.#guessed() : null
    if (binding.value !== null) return yield* resultOf(this.#routerOf(binding.value))
    return binding.resultOf?.index === 0
      ? yield* resultOf(this.#routerOf(binding.resultOf.call))
      : null
  }

  #routerTyped(type: Node, node: Node): HeldRouter | null {
    const role = registersAs(type)
    if (role === null) return null
    return role === "group" && this.#isOwnParameter(node) ? held({ isHanded: true }) : heldAs(role)
  }

  #isOwnParameter(node: Node): boolean {
    const found = lookupName(scopesOf(node.tree), node, node.text)
    return (
      found.where === "local" &&
      found.binding.kind === "parameter" &&
      found.scope.node.id === this.#definition?.id
    )
  }

  *#routerSelected(selection: Node): Descent<HeldRouter | null> {
    const operand = selection.childForFieldName("operand")
    if (operand === null) return null
    // An engine embeds its root group, which registers where it does.
    if (selection.childForFieldName("field")?.text === "RouterGroup") {
      const holder = yield* resultOf(this.#routerOf(operand))
      if (holder !== null && !holder.isGuessed) return holder
    }
    return this.#guessed()
  }

  /** What a call gives, once what it registers is recorded. */
  *#routerAfter(call: Node): Descent<HeldRouter | null> {
    const known = this.#afterCall.get(call.id)
    if (known !== undefined) return known
    this.#afterCall.set(call.id, null)
    const router = yield* resultOf(this.#routerGiven(call))
    this.#afterCall.set(call.id, router)
    return router
  }

  *#routerGiven(call: Node): Descent<HeldRouter | null> {
    const made = ginFunctionOf(call)
    if (made !== null) {
      if (!ENGINE_MAKERS.has(made)) return null
      this.makes ??= `gin.${made}`
      return held()
    }
    const callee = throughParentheses(call.childForFieldName("function") ?? call)
    const operand = callee.childForFieldName("operand")
    const method = callee.childForFieldName("field")?.text
    if (callee.type === "selector_expression" && operand !== null && method !== undefined) {
      const isAnothers = importedCalleeOf(call) !== null || declaresMethod(operand, method)
      const router = isAnothers ? null : yield* resultOf(this.#routerOf(operand))
      const after = router === null ? undefined : this.#register(router, method, call)
      if (after !== undefined) return after
    }
    yield* resultOf(this.#handOff(call))
    return this.#routerReturned(call)
  }

  /** The router a call on one gives, null for none, and undefined for a method that is no router's. */
  #register(router: HeldRouter, method: string, call: Node): HeldRouter | null | undefined {
    const args = argumentsOf(call)
    const shown = readCallee(call)?.segments.join(".") ?? method
    if (method === "Use") {
      this.#use(router, shown, aheadBy(args))
      return router
    }
    if (method === "Group") {
      const [path, ...ahead] = args
      if (path === undefined || (router.isGuessed && writtenPath(path) === null)) return undefined
      const inherited = router.isGroup ? router.ahead : NOTHING_AHEAD
      return held({
        ...router,
        origin: router.origin ?? router,
        isGroup: true,
        path: pathUnder(router.path, writtenPath(path) ?? UNKNOWN_HTTP_PREFIX),
        ahead: joinAhead([inherited, aheadBy(ahead)]),
      })
    }
    const route = routeBy(method, args)
    if (route === null) return method === "With" ? router : undefined
    if (router.isGuessed && !readsAsRoute(route)) return undefined
    this.#routed.add(router.origin ?? router)
    const { handler, ahead } = answeringBy(route.handlers)
    this.#registered.push({
      kind: "route",
      router,
      shown,
      methods: route.methods,
      path: route.path === null ? null : pathUnder(router.path, route.path),
      ahead: joinAhead([router.isGroup ? router.ahead : NOTHING_AHEAD, ahead]),
      handler,
    })
    return router
  }

  // What an engine is given runs ahead of all that is registered on it later, by whichever function.
  #use(router: HeldRouter, shown: string, ahead: Ahead): void {
    if (router.isGroup) router.ahead = joinAhead([router.ahead, ahead])
    else this.#registered.push({ kind: "use", router, shown, ahead })
  }

  *#handOff(call: Node): Descent<void> {
    const routers: HeldRouter[] = []
    for (const argument of argumentsOf(call)) {
      const router = yield* resultOf(this.#routerOf(argument))
      if (router !== null && !router.isGuessed) routers.push(router)
    }
    if (routers.length === 0 || serves(call)) return
    const to = calledFunction(call)
    if (to === null) return
    const ahead = joinAhead(routers.map((each) => (each.isGroup ? each.ahead : NOTHING_AHEAD)))
    this.#registered.push({ kind: "handed", routers, to, ahead })
  }

  /** The router a function of the workspace gives: by the type this file declares it with, or a guess. */
  #routerReturned(call: Node): HeldRouter | null {
    const name = calledFunction(call)?.target ?? null
    if (name === null) return null
    const [declared] = scopesOf(call.tree).file.declared.get(name) ?? []
    if (declared === undefined) return this.#guessed()
    // Of several results, the first is what the names the call is given to are read as.
    const [type] = declared.type === "function_declaration" ? resultTypesOf(declared) : []
    return type == null ? null : this.#routerTyped(type, call)
  }

  #guessed(): HeldRouter | null {
    return this.#guesses ? held({ path: UNKNOWN_HTTP_PREFIX, isGuessed: true }) : null
  }
}

/** What a name or a field holds a router under, a name the function declares by its declaration. */
function keyOf(node: Node): Binding | string {
  if (node.type !== "identifier") return node.text
  const found = lookupName(scopesOf(node.tree), node, node.text)
  return found.where === "local" ? found.binding : node.text
}

/** The router a name holds once it is assigned, as its type says it where what it is given does not. */
function routerOnceGiven(holder: Node, given: HeldRouter | null): HeldRouter | null {
  if (given !== null && !given.isGuessed) return given
  const type = typeOf(holder)
  const role = type === null ? null : registersAs(type)
  return role === null ? given : heldAs(role)
}

/** Whether the file writes the method for the type a value has, which one it embeds then gives none. */
function declaresMethod(value: Node, method: string): boolean {
  const type = typeOf(value)
  const { methods } = scopesOf(value.tree).file
  return type !== null && methods.has(`${namedTypeOf(type)}.${method}`)
}

/** A router only its type is known of: a group's path is what it was made with, somewhere else. */
function heldAs(role: RouterRole): HeldRouter {
  return role === "engine" ? held() : held({ path: UNKNOWN_HTTP_PREFIX })
}

function held(router: Partial<HeldRouter> = {}): HeldRouter {
  return {
    origin: null,
    isHanded: false,
    path: "/",
    isGroup: false,
    isGuessed: false,
    ahead: NOTHING_AHEAD,
    ...router,
  }
}

interface WrittenRoute {
  readonly methods: readonly string[]
  readonly path: string | null
  readonly handlers: readonly Node[]
}

/** What an engine or a group registers by a method of its own; null for a method of another kind. */
function routeBy(method: string, args: readonly Node[]): WrittenRoute | null {
  const [first, second, ...rest] = args
  if (first === undefined) return null
  if (VERBS.has(method) || method === "Any") {
    return {
      methods: [method === "Any" ? "*" : method],
      path: writtenPath(first),
      handlers: args.slice(1),
    }
  }
  if (method === "Handle" || method === "Match") {
    if (second === undefined) return null
    return { methods: methodsNamed(first), path: writtenPath(second), handlers: rest }
  }
  const files = STATIC_PATHS.get(method)
  if (files === undefined || second === undefined) return null
  const path = writtenPath(first)
  return { methods: ["GET"], path: path === null ? null : `${path}${files}`, handlers: [] }
}

/** Whether a call on a value nothing types reads as a route all the same, as no HTTP client's does. */
function readsAsRoute({ path, handlers }: WrittenRoute): boolean {
  const last = handlers.at(-1)
  return path !== null && last !== undefined && mayBeHandler(last)
}

const STANDARD_SERVERS = /^net\//

/** Whether a call serves the router it is handed, as `http.ListenAndServe` does, and registers nothing. */
function serves(call: Node): boolean {
  const path = importedCalleeOf(call)?.path
  return path !== undefined && (path === GIN_MODULE || STANDARD_SERVERS.test(path))
}

/** `x` of `&x` and `*x`, which register where it does. */
function pointedTo(written: Node): Node {
  let node = throughParentheses(written)
  while (node.type === "unary_expression") {
    const operator = node.childForFieldName("operator")?.type
    const operand = node.childForFieldName("operand")
    if ((operator !== "&" && operator !== "*") || operand === null) return node
    node = throughParentheses(operand)
  }
  return node
}
