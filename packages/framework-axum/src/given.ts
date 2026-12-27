import { type Descent, descend, resultOf } from "@aburi/core"
import {
  argumentsOf,
  identifierName,
  lookupName,
  pathSegments,
  ROOT_SEGMENTS,
  scopesOf,
  tailOf,
  usedPath,
} from "@aburi/rust-support"
import { perTree, walkDescendants, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { axumPathOf, axumTypeNamed, type Reach, typeNamesIn } from "./axum"
import { BRANCHES, branchesOf, calleeOf, chainOf } from "./chains"

/** What routes are registered on, a router or one route of it. */
export type Built = "Router" | "MethodRouter"

/**
 * What of axum's a function gives, `Router` for `Result<Router>`: by the type it says, or by the
 * value itself where that is one this file shows being made.
 */
export function givenBy(definition: Node, reach: Reach): Built | null {
  return descend(readGiven(definition, reach))
}

/** Whether a call is of a function of this file that gives a router. */
export function givesRouter(call: Node, reach: Reach): boolean {
  return descend(isGivenRouter(call, reach))
}

/** What a function gives back: its tail, and what each `return` in it is written with. */
export function valuesGivenBy(body: Node): Node[] {
  const tail = tailOf(body)
  const returned = [...walkDescendants(body)].flatMap((node) =>
    node.type === "return_expression" ? writtenChildren(node).slice(0, 1) : [],
  )
  return tail === null || tail.type === "return_expression" ? returned : [...returned, tail]
}

/** Whether a type, as `namedTypeOf` names it, is axum's router, an alias of this file's included. */
export function isRouterType(name: string, at: Node, reach: Reach): boolean {
  if (axumTypeNamed(name, at, reach) === "Router") return true
  const aliased = aliasedBy(name, at)
  return aliased !== null && builtAs(aliased, reach) === "Router"
}

/**
 * The method that makes a router, `new` for `Router::new()`; null for any other call. One that a
 * module of the workspace gives under the name is axum's where it `isExpected` to be a router.
 */
export function routerMaker(call: Node, reach: Reach, isExpected = false): string | null {
  const callee = calleeOf(call)
  const path = usedPath(callee) ?? []
  const [type, made = ""] = path.slice(-2)
  if (type !== "Router" || !MAKES.has(made)) return null
  const mayBeAxums = isExpected && ROOT_SEGMENTS.has(path[0] ?? "")
  return mayBeAxums || axumPathOf(callee, reach) !== null ? made : null
}

export const MAKES: ReadonlySet<string> = new Set(["new", "default"])

/** What a call gives back as it is handed it: `app` for `Ok(app)`, `Arc::new(app)` and `take(&mut app)`. */
export function passedOnBy(call: Node): Node | null {
  const [name = "", owner = ""] = (pathSegments(calleeOf(call)) ?? []).slice(-2).reverse()
  const passesOn = GIVES_BACK.has(name) || (MAKES.has(name) && HOLDERS.has(owner))
  return passesOn ? (argumentsOf(call)[0] ?? null) : null
}

const HOLDERS: ReadonlySet<string> = new Set(["Box", "Arc"])

const GIVES_BACK: ReadonlySet<string> = new Set(["Ok", "Some", "take"])

/** What runs a router as the service it is, and gives a response or that service. */
export const ANSWERS: ReadonlySet<string> = new Set([
  "as_service",
  "call",
  "has_routes",
  "into_service",
  "oneshot",
  "ready",
])

const givenIn = perTree(() => new Map<string, Built | null>())

function* readGiven(definition: Node, reach: Reach): Descent<Built | null> {
  const type = definition.childForFieldName("return_type")
  if (type === null) return null
  const key = `${reach} ${definition.id}`
  const known = givenIn(definition.tree)
  const read = known.get(key)
  if (read !== undefined) return read
  // One that gives what it calls itself for says nothing more.
  known.set(key, null)
  const body = definition.childForFieldName("body")
  let given = builtAs(type, reach)
  if (given === null && body !== null && (yield* resultOf(givesOne(body, reach)))) given = "Router"
  known.set(key, given)
  return given
}

function* givesOne(body: Node, reach: Reach): Descent<boolean> {
  for (const value of valuesGivenBy(body)) {
    if (yield* resultOf(isRouter(value, reach))) return true
  }
  return false
}

function* isRouter(value: Node, reach: Reach): Descent<boolean> {
  const { start, links } = chainOf(value)
  if (links.some(({ name }) => ANSWERS.has(name))) return false
  if (BRANCHES.has(start.type)) {
    for (const branch of branchesOf(start)) {
      if (yield* resultOf(isRouter(branch, reach))) return true
    }
    return false
  }
  if (start.type !== "call_expression") return false
  if (routerMaker(start, reach) !== null) return true
  const passed = passedOnBy(start)
  return yield* resultOf(passed === null ? isGivenRouter(start, reach) : isRouter(passed, reach))
}

function* isGivenRouter(call: Node, reach: Reach): Descent<boolean> {
  const callee = calleeOf(call)
  if (callee.type !== "identifier") return false
  const found = lookupName(scopesOf(call.tree), callee, identifierName(callee))
  for (const item of found.where === "item" ? found.declarations : []) {
    if ((yield* resultOf(readGiven(item, reach))) === "Router") return true
  }
  return false
}

/** What a type gives a value of, through what holds it and what this file names it by. */
function builtAs(type: Node, reach: Reach): Built | null {
  const names = typeNamesIn(type)
  const read = new Set<number>()
  for (const name of names) {
    const own = axumPathOf(name, reach)?.at(-1)
    if (own === "Router" || own === "MethodRouter") return own
    const aliased = name.type === "type_identifier" ? aliasedBy(identifierName(name), name) : null
    if (aliased === null || read.has(aliased.id)) continue
    read.add(aliased.id)
    names.push(...typeNamesIn(aliased))
  }
  return null
}

/** The type this file declares a name for, `Router<App>` for `type AppRouter = Router<App>`. */
function aliasedBy(name: string, at: Node): Node | null {
  const found = lookupName(scopesOf(at.tree), at, name)
  if (found.where !== "item") return null
  const alias = found.declarations.find(({ type }) => type === "type_item")
  return alias?.childForFieldName("type") ?? null
}
