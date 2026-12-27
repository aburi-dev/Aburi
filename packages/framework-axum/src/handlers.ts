import { argumentsOf, isAsync, namedTypeOf, typeContextOf, usedPathOf } from "@aburi/rust-support"
import {
  type Ahead,
  joinAhead,
  NOTHING_AHEAD,
  perTree,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { axumNamesIn, axumTypeNamed, type Reach } from "./axum"
import { linkAt } from "./chains"
import { aheadByType, extractorTraitOf, isExtractedHere, readType } from "./extractors"
import { answeringBy } from "./method-routers"

/** What a function is to a request axum runs through it. */
export interface RequestRole {
  readonly role: "handler" | "middleware" | "extractor"
  readonly evidence: string
  /** What reads each of its arguments off the request, but axum's own. */
  readonly ahead: Ahead
}

/** Reads a function as axum calls it: with what its arguments are read off a request as. */
export function requestRoleOf(
  { name, decorators }: Pick<SymbolCandidate<unknown>, "name" | "decorators">,
  definition: Node,
  reach: Reach,
): RequestRole | null {
  const trait = extractorTraitOf(definition)
  if (trait !== null) return { role: "extractor", evidence: trait, ahead: NOTHING_AHEAD }
  const listed = definition.childForFieldName("parameters")
  const parameters = listed === null ? [] : writtenChildren(listed)
  if (!isAsync(definition) || parameters.some(({ type }) => type === "self_parameter")) return null
  const types = parameters.flatMap((parameter) => parameter.childForFieldName("type") ?? [])
  // What is read off a request is of one type, and the function's own to hold.
  if (types.some(({ type }) => NOT_READ.has(type))) return null
  const own = types.map((type) => axumTypeOf(type, reach))
  const handsOn = own.find((type) => type === "Next" || type === "Response")
  const gives = axumNamesIn(definition.childForFieldName("return_type"), reach)
  if (handsOn !== undefined || gives.includes("Request")) {
    const evidence = handsOn ?? "Request"
    return { role: "middleware", evidence, ahead: aheadByArguments(types, own) }
  }
  const evidence =
    decorators.find(({ name: attribute }) => DEBUG_HANDLER.test(attribute))?.name ??
    own.find((type) => type !== null && !NOT_EXTRACTED.has(type)) ??
    gives.find((type) => RESPONSES.has(type)) ??
    types
      .map((type) => namedTypeOf(type))
      .find((type) => type !== null && isExtractedHere(type, definition)) ??
    (registeredIn(definition, reach).has(name) ? "route" : null)
  if (evidence === null) return null
  return { role: "handler", evidence, ahead: aheadByArguments(types, own) }
}

const NOT_READ: ReadonlySet<string> = new Set(["abstract_type", "pointer_type", "reference_type"])

/** What of axum's a function takes from the code that calls it, and no handler from a request. */
const NOT_EXTRACTED: ReadonlySet<string> = new Set(["Error", "MethodRouter", "Router"])

const DEBUG_HANDLER = /(?:^|\W)debug_handler$/

function aheadByArguments(types: readonly Node[], own: readonly (string | null)[]): Ahead {
  return joinAhead(
    types.map((type, at) =>
      own[at] !== null || isStandard(type)
        ? NOTHING_AHEAD
        : aheadByType(type, at === types.length - 1),
    ),
  )
}

/** The name of axum's a type has, `State` for `State<App>`, through an `Option` or a `Result`. */
function axumTypeOf(type: Node, reach: Reach): string | null {
  const read = readType(type)
  const name = read === null ? null : namedTypeOf(read)
  if (name === null) return null
  const named = axumTypeNamed(name, type, "said")
  if (named !== null || reach === "said") return named
  const guessed = axumTypeNamed(name, type, reach)
  return guessed !== null && EXTRACTORS.has(guessed) ? guessed : null
}

/** What a handler may take that only axum has under the name, for a file a glob brings it into. */
const EXTRACTORS: ReadonlySet<string> = new Set([
  "ConnectInfo",
  "Extension",
  "Form",
  "Json",
  "MatchedPath",
  "Multipart",
  "Next",
  "OriginalUri",
  "Path",
  "Query",
  "State",
  "WebSocketUpgrade",
])

/**
 * Whether a type is none a workspace or a guard's crate declares: `String`, `HeaderMap`, `Bytes`, or
 * a type parameter of the function's.
 */
function isStandard(type: Node): boolean {
  const read = readType(type)
  const name = read === null ? null : namedTypeOf(read, typeContextOf(type))
  const path = name === null ? null : usedPathOf(name.split("."), type)
  return name === null || STANDARD_CRATES.has(path?.[0] ?? "")
}

const STANDARD_CRATES: ReadonlySet<string> = new Set(["bytes", "http", "hyper", "std"])

/** What a function says it answers a request with: `impl IntoResponse`, `Json<User>`. */
const RESPONSES: ReadonlySet<string> = new Set([
  "Html",
  "IntoResponse",
  "Json",
  "Redirect",
  "Response",
  "Sse",
])

const registeredByTree = perTree(() => new Map<Reach, ReadonlySet<string>>())

/** The functions a file registers on its own routes, each as the Symbol it is names it. */
function registeredIn(at: Node, reach: Reach): ReadonlySet<string> {
  const known = registeredByTree(at.tree)
  let registered = known.get(reach)
  if (registered === undefined) {
    registered = new Set(handlersIn(at.tree.rootNode, reach))
    known.set(reach, registered)
  }
  return registered
}

function* handlersIn(root: Node, reach: Reach): Generator<string> {
  for (const node of walkDescendants(root)) {
    if (linkAt(node)?.name !== "route") continue
    const [, answering] = argumentsOf(node)
    if (answering === undefined) continue
    for (const { handler } of answeringBy(answering, reach)) {
      if (handler !== null) yield handler.target
    }
  }
}
