import { type Descent, descend, resultOf } from "@aburi/core"
import { argumentsOf, identifierName, type NamedFunction, usedPath } from "@aburi/rust-support"
import { type Ahead, joinAhead, NOTHING_AHEAD, walkDescendants } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import type { Reach } from "./axum"
import { BRANCHES, branchesOf, calleeOf, chainOf } from "./chains"
import { aheadBy, functionAt } from "./layers"

/** The methods one handler of a route answers, and what runs ahead of it alone. */
export interface Answering {
  readonly methods: readonly string[]
  /** What answers; null where that is the registering function's own code, or nothing names it. */
  readonly handler: NamedFunction | null
  readonly ahead: Ahead
}

const ANY = "*"

const METHODS: ReadonlySet<string> = new Set([
  "GET",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "HEAD",
  "OPTIONS",
  "TRACE",
  "CONNECT",
])

const SERVICE = "_service"

/**
 * What a route answers with, `get(show).delete(remove).layer(auth)`. One that a function of the
 * workspace gives answers any method there, as far as this file says.
 */
export function answeringBy(written: Node, reach: Reach): readonly Answering[] {
  return descend(readMethodRouter(written, reach))
}

function* readMethodRouter(written: Node, reach: Reach): Descent<readonly Answering[]> {
  const { start, links } = chainOf(written)
  let answering: readonly Answering[] = []
  if (BRANCHES.has(start.type)) {
    for (const branch of branchesOf(start)) {
      answering = [...answering, ...(yield* resultOf(readMethodRouter(branch, reach)))]
    }
  } else answering = answeringFirst(start, reach)
  for (const { name, args } of links) {
    const [first] = args
    if (first === undefined) continue
    if (name === "merge") {
      answering = [...answering, ...(yield* resultOf(readMethodRouter(first, reach)))]
    } else if (LAYERS.has(name)) {
      const around = aheadBy(first, reach)
      answering = answering.map((each) => ({ ...each, ahead: joinAhead([around, each.ahead]) }))
    } else answering = [...answering, ...answeringOn(name, args, reach)]
  }
  return answering
}

/** What puts a layer around the routes or the handlers registered before it. */
export const LAYERS: ReadonlySet<string> = new Set(["layer", "route_layer"])

function answeringFirst(start: Node, reach: Reach): readonly Answering[] {
  if (start.type !== "call_expression") return []
  const called = usedPath(calleeOf(start))?.at(-1)
  if (called !== undefined) {
    const answering = answeringOn(called, argumentsOf(start), reach)
    if (answering.length > 0 || called === "new" || called === "default") return answering
  }
  const handler = functionAt(start)
  return handler === null ? [] : [{ methods: [ANY], handler, ahead: NOTHING_AHEAD }]
}

/** What `get(handler)` and `.get(handler)` answer; nothing for a function that registers none. */
function answeringOn(name: string, args: readonly Node[], reach: Reach): readonly Answering[] {
  const [first, second] = args
  const isService = name.endsWith(SERVICE)
  const registers = isService ? name.slice(0, -SERVICE.length) : name
  const method = registers.toUpperCase()
  if (first === undefined) return []
  if (registers === "on") {
    return second === undefined ? [] : [answeredBy(methodsIn(first), second, isService, reach)]
  }
  if (registers !== "any" && (registers === method || !METHODS.has(method))) return []
  return [answeredBy([registers === "any" ? ANY : method], first, isService, reach)]
}

/** The methods a filter lets through, `MethodFilter::GET.or(MethodFilter::POST)`. */
function methodsIn(filter: Node): readonly string[] {
  const named = [filter, ...walkDescendants(filter)].flatMap((node) =>
    node.type === "identifier" && METHODS.has(node.text) ? [node.text] : [],
  )
  return named.length === 0 ? [ANY] : named
}

function answeredBy(
  methods: readonly string[],
  written: Node,
  isService: boolean,
  reach: Reach,
): Answering {
  const { start, links } = chainOf(written)
  const around = links
    .filter(({ name }) => LAYERS.has(name))
    .flatMap(({ args }) => args.map((layer) => aheadBy(layer, reach)))
  return {
    methods,
    handler: isService ? null : functionAt(start),
    ahead: joinAhead(around.reverse()),
  }
}

/** Whether a call reads as a `MethodRouter` by its name alone, as no other library's second argument does. */
export function readsAsMethodRouter(written: Node): boolean {
  const { start } = chainOf(written)
  if (start.type !== "call_expression") return false
  const callee = calleeOf(start)
  const name = callee.type === "identifier" ? identifierName(callee) : usedPath(callee)?.at(-1)
  const registers = name?.endsWith(SERVICE) === true ? name.slice(0, -SERVICE.length) : name
  return (
    registers === "any" ||
    registers === "on" ||
    (registers !== undefined && METHODS.has(registers.toUpperCase()) && !METHODS.has(registers))
  )
}
