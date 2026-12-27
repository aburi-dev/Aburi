import { type Descent, descend, resultOf, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import {
  argumentsOf,
  type Binding,
  calledFunction,
  identifierName,
  isRecordedCall,
  lookupName,
  type NamedFunction,
  pathSegments,
  scopesOf,
  tailOf,
  typeOf,
} from "@aburi/rust-support"
import {
  type Ahead,
  joinAhead,
  NOTHING_AHEAD,
  pathUnder,
  throughParentheses,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { axumPathOf, axumTypeNamed, builtBy, type Reach } from "./axum"
import { BRANCHES, branchesOf, calleeOf, type Link, linkAt, readThrough } from "./chains"
import { aheadBy } from "./layers"
import { type Answering, answeringBy, LAYERS, readsAsMethodRouter } from "./method-routers"
import { writtenPath } from "./paths"

const ROOT = "/"

/** What is registered on a router, under the path it is reached by from that router. */
export type Registration =
  | ({
      readonly kind: "route"
      /** In the core's grammar; null where the file does not say it, or no path of it can. */
      readonly path: string | null
    } & Answering)
  /** A router a function gives, or registers on the one it is handed. */
  | {
      readonly kind: "mount"
      readonly path: string
      readonly to: NamedFunction
      readonly ahead: Ahead
    }
  /** Layers around what the caller registered on the router the function is handed. */
  | { readonly kind: "use"; readonly path: string; readonly ahead: Ahead }

interface HeldRouter {
  /** Whether the function did not make it, so what is on it is under a path its callers say. */
  readonly isHanded: boolean
  registered: Registration[]
  changes: number
  /** How many changes had been made when another router came to hold what this one does. */
  heldAfter: number | null
  /** What it is a clone of, as it was then. */
  readonly source: { readonly router: HeldRouter; readonly changes: number } | null
}

export interface RouterReading {
  readonly registered: readonly Registration[]
  /** Whether the function's own caller says where its routes are. */
  readonly isPlacedByCaller: boolean
  /** What the function builds or adds to a router by: `Router::new`, `route`, or another function. */
  readonly evidence: readonly string[]
}

/**
 * Reads the routers a function builds, each call in the order it is written, since a layer is put
 * around the routes registered before it alone.
 */
export function readRouters(definition: Node, reach: Reach): RouterReading {
  const body = definition.childForFieldName("body")
  const walk = new RouterWalk(reach)
  for (const node of body === null ? [] : walkDescendants(body)) walk.read(node)
  const gives = builtBy(definition.childForFieldName("return_type"), reach)
  const given = gives === null || body === null ? [] : valuesGivenBy(body)
  if (gives === "MethodRouter") {
    const answering = given.flatMap((value) => answeringBy(value, reach))
    return {
      registered: answering.map((each) => ({ kind: "route", path: ROOT, ...each })),
      isPlacedByCaller: true,
      evidence: [gives],
    }
  }
  for (const value of given) walk.readRouter(value)
  return walk.reading(gives !== null)
}

/** What a function gives back: its tail, and what each `return` in it is written with. */
function valuesGivenBy(body: Node): Node[] {
  const tail = tailOf(body)
  const returned = [...walkDescendants(body)].flatMap((node) =>
    node.type === "return_expression" ? writtenChildren(node).slice(0, 1) : [],
  )
  return tail === null || tail.type === "return_expression" ? returned : [...returned, tail]
}

class RouterWalk {
  readonly #reach: Reach
  readonly #routers: HeldRouter[] = []
  readonly #used = new Set<string>()
  readonly #called = new Set<string>()
  readonly #afterCall = new Map<number, HeldRouter | null>()
  readonly #byName = new Map<Binding | string, HeldRouter | null>()
  /** The values read as routers whatever they show, by where they are used. */
  readonly #expected = new Set<number>()

  constructor(reach: Reach) {
    this.#reach = reach
  }

  read(node: Node): void {
    if (isRecordedCall(node)) descend(this.#routerOf(node, false))
    else if (node.type === "assignment_expression") descend(this.#assigned(node))
  }

  /** Reads a value a router is what is wanted of. */
  readRouter(value: Node): void {
    descend(this.#routerOf(value, true))
  }

  reading(givesRouter: boolean): RouterReading {
    // A clone nothing was added to registers what the router it is of does.
    const own = this.#routers.filter(
      ({ isHanded, registered, changes, heldAfter, source }) =>
        heldAfter !== changes &&
        (source === null || changes > 0) &&
        // One that is handed to the function and only handed on by it is being served.
        registered.some(({ kind }) => !isHanded || givesRouter || kind !== "mount"),
    )
    return {
      registered: own.flatMap((router) => router.registered),
      isPlacedByCaller: givesRouter || own.some((router) => router.isHanded),
      evidence: [...(this.#used.size > 0 ? this.#used : this.#called)],
    }
  }

  *#assigned(assignment: Node): Descent<void> {
    const left = assignment.childForFieldName("left")
    const right = assignment.childForFieldName("right")
    if (left === null || right === null) return
    const router = yield* resultOf(this.#routerOf(right, false))
    if (router !== null) this.#byName.set(keyOf(throughParentheses(left)), router)
  }

  /** The router an expression is; null for a value that is none, or that only `isExpected` says is. */
  *#routerOf(written: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const node = readThrough(written)
    switch (node.type) {
      case "call_expression":
        return yield* resultOf(this.#routerAfter(node, isExpected))
      case "identifier":
      case "field_expression":
        return yield* resultOf(this.#routerNamed(node, isExpected))
      default:
        return BRANCHES.has(node.type)
          ? yield* resultOf(this.#routerOfEach(branchesOf(node), isExpected))
          : null
    }
  }

  /** The one router the branches of an expression give, holding what is registered in any. */
  *#routerOfEach(branches: readonly Node[], isExpected: boolean): Descent<HeldRouter | null> {
    const routers = new Set<HeldRouter>()
    for (const branch of branches) {
      const router = yield* resultOf(this.#routerOf(branch, isExpected))
      if (router !== null) routers.add(router)
    }
    const [only, ...others] = routers
    if (only === undefined || others.length === 0) return only ?? null
    const either = this.#held([...routers].some((router) => router.isHanded))
    for (const router of routers) this.#hold(either, router, ROOT)
    return either
  }

  *#routerNamed(node: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const key = keyOf(node)
    const known = this.#byName.get(key)
    if (known !== undefined && (known !== null || !isExpected || this.#expected.has(node.id))) {
      return known
    }
    if (isExpected) this.#expected.add(node.id)
    this.#byName.set(key, null)
    const router = yield* resultOf(this.#routerHeldBy(node, isExpected))
    this.#byName.set(key, router)
    return router
  }

  *#routerHeldBy(node: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const type = typeOf(node)
    if (type !== null) {
      return axumTypeNamed(type, node, this.#reach) === "Router" ? this.#held(true) : null
    }
    if (node.type !== "identifier") return isExpected ? this.#held(true) : null
    const found = lookupName(scopesOf(node.tree), node, identifierName(node))
    if (found.where !== "local") return null
    const { kind, value } = found.binding
    if (value !== null) return yield* resultOf(this.#routerOf(value, isExpected))
    return isExpected && kind === "parameter" ? this.#held(true) : null
  }

  /** What a call gives, once what it registers is recorded. */
  *#routerAfter(call: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const known = this.#afterCall.get(call.id)
    if (known !== undefined && (known !== null || !isExpected || this.#expected.has(call.id))) {
      return known
    }
    if (isExpected) this.#expected.add(call.id)
    this.#afterCall.set(call.id, null)
    const router = yield* resultOf(this.#routerGiven(call, isExpected))
    this.#afterCall.set(call.id, router)
    return router
  }

  *#routerGiven(call: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const link = linkAt(call)
    if (link !== null) {
      const isRouter = isExpected || this.#isCalledOnRouter(link)
      const router = yield* resultOf(this.#routerOf(link.on, isRouter))
      if (router !== null) return yield* resultOf(this.#register(router, link))
    }
    return yield* resultOf(this.#routerReturned(call, isExpected))
  }

  /** Whether nothing but a router has the method, as it is called. */
  #isCalledOnRouter({ name, args: [first, second] }: Link): boolean {
    if (SERVES.has(name)) return true
    if (!ROUTES.has(name) || this.#reach === "said") return false
    if (first === undefined || second === undefined) return false
    return writtenPath(first) !== null && readsAsMethodRouter(second)
  }

  /** The router a method of one gives, with what the method adds to it. */
  *#register(router: HeldRouter, { name, args }: Link): Descent<HeldRouter | null> {
    const [first, second] = args
    if (ANSWERS.has(name)) return null
    if (first === undefined) return name === "clone" ? this.#cloneOf(router) : router
    if (LAYERS.has(name)) {
      changed(router)
      const ahead = aheadBy(first, this.#reach)
      router.registered = router.registered.map((each) => ({
        ...each,
        ahead: joinAhead([ahead, each.ahead]),
      }))
      if (router.isHanded) router.registered.unshift({ kind: "use", path: ROOT, ahead })
      this.#used.add(name)
    } else if (name === "merge") {
      const merged = yield* resultOf(this.#routerOf(first, true))
      if (merged !== null) this.#hold(router, merged, ROOT)
      this.#used.add(name)
    } else if (second !== undefined && NESTS.has(name)) {
      const nested = yield* resultOf(this.#routerOf(second, name === "nest"))
      const path = writtenPath(first) ?? UNKNOWN_HTTP_PREFIX
      if (nested !== null) this.#hold(router, nested, path)
      else if (name !== "nest") register(router, service(pathUnder(path, REST)))
      this.#used.add(name)
    } else if (second !== undefined && ROUTES.has(name)) {
      const path = writtenPath(first)
      const answering = answeringBy(second, this.#reach)
      register(router, ...answering.map((each) => ({ kind: "route" as const, path, ...each })))
      this.#used.add(name)
    } else if (second !== undefined && name === "route_service") {
      register(router, service(writtenPath(first)))
      this.#used.add(name)
    }
    return router
  }

  *#routerReturned(call: Node, isExpected: boolean): Descent<HeldRouter | null> {
    const callee = calleeOf(call)
    const segments = pathSegments(callee) ?? []
    const [name = "", owner] = [segments.at(-1), segments.at(-2)]
    const axum = axumPathOf(callee, this.#reach)
    if (MAKES.has(name) && owner !== undefined) {
      if (axum?.at(-2) === "Router") {
        this.#used.add(`Router::${name}`)
        return this.#held(false)
      }
      // `Box::new(app)` holds what it is given, and any other type makes a value of its own.
      const [held] = HOLDERS.has(owner) ? argumentsOf(call) : []
      return held === undefined ? null : yield* resultOf(this.#routerOf(held, isExpected))
    }
    if (axum?.at(-1) === "serve") {
      const served = argumentsOf(call).at(-1)
      if (served !== undefined) yield* resultOf(this.#routerOf(served, true))
      return null
    }
    const args = argumentsOf(call)
    if (GIVES_BACK.has(name)) {
      const [held] = args
      return held === undefined ? null : yield* resultOf(this.#routerOf(held, isExpected))
    }
    const to = calledFunction(call)
    if (to === null) return null
    let handed: HeldRouter | null = null
    for (const argument of args) {
      handed ??= yield* resultOf(this.#routerOf(argument, false))
    }
    if (handed === null && !isExpected && !this.#givesRouter(call)) return null
    const router = handed ?? this.#held(false)
    register(router, { kind: "mount", path: ROOT, to, ahead: NOTHING_AHEAD })
    this.#called.add(`${handed === null ? "takes" : "hands"}:${to.target}`)
    return router
  }

  /** Whether this file declares the function a call calls as one that gives a router. */
  #givesRouter(call: Node): boolean {
    const callee = calleeOf(call)
    if (callee.type !== "identifier") return false
    const found = lookupName(scopesOf(call.tree), callee, identifierName(callee))
    if (found.where !== "item") return false
    return found.declarations.some(
      (item) => builtBy(item.childForFieldName("return_type"), this.#reach) === "Router",
    )
  }

  #held(isHanded: boolean, source: HeldRouter["source"] = null): HeldRouter {
    const router = { isHanded, registered: [], changes: 0, heldAfter: null, source }
    this.#routers.push(router)
    return router
  }

  #cloneOf(router: HeldRouter): HeldRouter {
    const clone = this.#held(router.isHanded, { router, changes: router.changes })
    clone.registered = [...router.registered]
    return clone
  }

  #hold(router: HeldRouter, held: HeldRouter, path: string): void {
    standsForSource(held)
    held.heldAfter = held.changes
    register(router, ...held.registered.map((each) => under(path, each)))
  }
}

function register(router: HeldRouter, ...registrations: readonly Registration[]): void {
  changed(router)
  for (const each of registrations) router.registered.push(each)
}

function changed(router: HeldRouter): void {
  standsForSource(router)
  router.changes++
}

/** Marks what a clone in use is of as held by it. */
function standsForSource({ source }: HeldRouter): void {
  if (source === null) return
  standsForSource(source.router)
  source.router.heldAfter = Math.max(source.router.heldAfter ?? 0, source.changes)
}

function under(path: string, each: Registration): Registration {
  if (each.kind !== "route") return { ...each, path: pathUnder(path, each.path) }
  return { ...each, path: each.path === null ? null : pathUnder(path, each.path) }
}

/** What a variable or a field holds a router under, the variable by its declaration. */
function keyOf(node: Node): Binding | string {
  if (node.type !== "identifier") return node.text
  const found = lookupName(scopesOf(node.tree), node, identifierName(node))
  return found.where === "local" ? found.binding : node.text
}

function service(path: string | null): Registration {
  return { kind: "route", path, methods: ["*"], handler: null, ahead: NOTHING_AHEAD }
}

const REST = "{path...}"

const MAKES: ReadonlySet<string> = new Set(["new", "default"])

const ROUTES: ReadonlySet<string> = new Set(["route", "route_with_tsr"])

const NESTS: ReadonlySet<string> = new Set(["nest", "nest_service"])

/** What only a router is made ready to be served by. */
const SERVES: ReadonlySet<string> = new Set([
  "into_make_service",
  "into_make_service_with_connect_info",
])

/** What runs a router as the service it is, and gives a response or that service. */
const ANSWERS: ReadonlySet<string> = new Set([
  "as_service",
  "call",
  "has_routes",
  "into_service",
  "oneshot",
  "ready",
])

const HOLDERS: ReadonlySet<string> = new Set(["Box", "Arc"])

/** `Ok(app)` and `mem::take(&mut self.router)`, which give what they are given. */
const GIVES_BACK: ReadonlySet<string> = new Set(["Ok", "Some", "take"])
