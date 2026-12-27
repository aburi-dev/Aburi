import {
  argumentsOf,
  calledFunction,
  canonicalText,
  literalOf,
  type NamedFunction,
  pathSegments,
  referredFunction,
} from "@aburi/rust-support"
import {
  type Ahead,
  joinAhead,
  line,
  NOTHING_AHEAD,
  throughParentheses,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { axumPathOf, type Reach } from "./axum"
import { BRANCHES, branchesOf, type Chain, calleeOf, chainOf, type Link } from "./chains"
import { aheadByType } from "./extractors"

/** What makes a layer of a function, which it takes last. */
const RUNS_A_FUNCTION: ReadonlySet<string> = new Set([
  "from_fn",
  "from_fn_with_state",
  "map_request",
  "map_request_with_state",
  "map_response",
  "map_response_with_state",
])

const RUNS_AN_EXTRACTOR: ReadonlySet<string> = new Set([
  "from_extractor",
  "from_extractor_with_state",
])

/** What a layer runs ahead of what it is put around, the first to see a request first. */
export function aheadBy(written: Node, reach: Reach): Ahead {
  const ahead: Ahead[] = []
  const unread = new Unread<Node | Link>([written])
  for (const next of unread) {
    if ("args" in next) {
      ahead.push({ names: [`${next.name}${spelledArguments(next.args)}`], calls: [] })
      continue
    }
    const chain = chainOf(next)
    const { start, links } = chain
    if (links.length === 0 && start.type === "tuple_expression") unread.add(writtenChildren(start))
    else if (links.length === 0 && BRANCHES.has(start.type)) unread.add(branchesOf(start))
    else if (isServiceBuilder(start)) unread.add(links.flatMap(layersOf))
    else ahead.push(aheadByOne(chain, reach))
  }
  return joinAhead(ahead)
}

/** `ServiceBuilder::new()`, which runs what it is given in the order it is written. */
function isServiceBuilder(start: Node): boolean {
  if (start.type !== "call_expression") return false
  const [owner, made] = pathSegments(calleeOf(start))?.slice(-2) ?? []
  return owner === "ServiceBuilder" && made === "new"
}

function layersOf(link: Link): readonly (Node | Link)[] {
  if (link.name === "layer" || link.name === "option_layer") return link.args
  return link.name === "into_inner" ? [] : [link]
}

function aheadByOne(chain: Chain, reach: Reach): Ahead {
  const { start, links } = chain
  // Its body is the registering function's own.
  if (start.type === "closure_expression") return NOTHING_AHEAD
  const made = links.length === 0 && start.type === "call_expression" ? start : null
  const maker = made === null ? undefined : axumPathOf(calleeOf(made), reach)?.at(-1)
  if (made !== null && maker !== undefined) {
    if (RUNS_A_FUNCTION.has(maker)) return aheadByFunction(made)
    if (RUNS_AN_EXTRACTOR.has(maker)) return aheadByExtractor(made)
  }
  return { names: [spelled(chain)], calls: [] }
}

function aheadByFunction(maker: Node): Ahead {
  const last = argumentsOf(maker).at(-1)
  if (last === undefined) return NOTHING_AHEAD
  const chain = chainOf(last)
  if (chain.start.type === "closure_expression") return NOTHING_AHEAD
  const run = functionAt(chain.start)
  return {
    names: [spelled(chain)],
    calls: run === null ? [] : [{ ...run, line: line(chain.start) }],
  }
}

/** The function a value is, or that a call gives it by. */
export function functionAt(node: Node): NamedFunction | null {
  return node.type === "call_expression" ? calledFunction(node) : referredFunction(node)
}

function aheadByExtractor(maker: Node): Ahead {
  const callee = maker.childForFieldName("function")
  const listed = callee?.childForFieldName("type_arguments") ?? null
  const [extracted] = listed === null ? [] : writtenChildren(listed)
  return extracted === undefined ? NOTHING_AHEAD : aheadByType(extracted, false)
}

/** A layer as `middleware` names it: each call by its name and each argument a literal or a name. */
function spelled({ start, links }: Chain): string {
  const isCall = start.type === "call_expression"
  const callee = isCall ? start.childForFieldName("function") : null
  const first =
    callee !== null
      ? `${canonicalText(callee)}${spelledArguments(argumentsOf(start))}`
      : BRANCHES.has(start.type)
        ? "…"
        : canonicalText(start)
  return [first, ...links.map(({ name, args }) => `.${name}${spelledArguments(args)}`)].join("")
}

function spelledArguments(args: readonly Node[]): string {
  const written = args.map((argument) => {
    const node = throughParentheses(argument)
    return literalOf(node) !== null || NAMES.has(node.type) ? canonicalText(node) : "…"
  })
  return `(${written.join(", ")})`
}

const NAMES: ReadonlySet<string> = new Set(["identifier", "scoped_identifier", "field_expression"])
