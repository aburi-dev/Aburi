import { makeRule, normalizeRuleText, unwrapValue } from "@aburi/core"
import { parentOf, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { objectLiteralOf, throughParentheses, walkDescendants } from "./ast-helpers"
import { callChainOf, writtenArguments } from "./call-chain"
import { returnedValues } from "./returned-value"
import {
  isCall,
  isConciseBody,
  isCut,
  ruleText,
  ruleTextWithout,
  ruleTextWithoutAny,
  statesReturn,
} from "./rules"

/** A piece of a schema that a rule may state. */
interface Part {
  readonly node: Node
  /** What is written before the chain that the call `node` is one of: `email: ` in an object. */
  readonly label: string
  /** The call before `node` in that chain, stated by a rule of its own. */
  readonly past: Node | null
}

interface Statement {
  /** `null` where the parts alone state it. */
  readonly text: string | null
  /** What the text leaves out, to be stated apart. */
  readonly parts: readonly Part[]
}

/**
 * The rules that state `schema` whole, however long it is written. One rule holds the text of what
 * fits it, less the objects its calls are handed, whose entries are stated one by one. A chain that
 * does not fit is stated call by call, and a call that does not, argument by argument. The `bodies`
 * are those the walk reads as functions of their own.
 */
export function schemaPartRules(schema: Node, bodies: readonly Node[]): Rule[] {
  const stated = bodies.filter(
    (body) => isConciseBody(body) && statesReturn(throughParentheses(body)),
  )
  const statedByWalk = new Set(stated.map((body) => body.id))
  const rules: Rule[] = []
  const unread = new Unread<Part>([whole(schema)])
  for (const part of unread) {
    const { text, parts } =
      inOneRule(part, statedByWalk) ??
      callByCall(part) ??
      argumentByArgument(part) ??
      cut(part, statedByWalk)
    if (text !== null && text !== LEFT_OUT) {
      rules.push(makeRule("value", placeOf(part), { expr: text }))
    }
    unread.add(parts)
  }
  return rules
}

const LEFT_OUT = "…"

function whole(node: Node): Part {
  return { node, label: "", past: null }
}

// A call of a chain starts where the chain does, and its name where the call itself is written.
function placeOf({ node, past }: Part): Node {
  if (past === null) return node
  return node.childForFieldName("function")?.childForFieldName("property") ?? node
}

function inOneRule(part: Part, statedByWalk: ReadonlySet<number>): Statement | null {
  const parts: Part[] = []
  const written = ruleTextWithout(part.node, (at) => {
    if (at.id === part.past?.id) return true
    const held = heldApart(at, part, statedByWalk)
    parts.push(...(held ?? []).map(whole))
    return held !== null
  })
  const text = `${part.label}${written}`
  return isCut(text) ? null : { text, parts }
}

function callByCall(part: Part): Statement | null {
  if (part.past !== null) return null
  const held = heldBy(part.node)
  const calls = callChainOf(unwrapValue(held))?.calls ?? []
  if (calls.length < 2) return null
  const label = labelOf(part, held)
  const parts = calls.map((node, at): Part => ({ node, label, past: calls[at - 1] ?? null }))
  return { text: null, parts }
}

function argumentByArgument(part: Part): Statement | null {
  const held = heldBy(part.node)
  const call = unwrapValue(held)
  const callee = call.type === "call_expression" ? call.childForFieldName("function") : null
  const handed = callee === null ? [] : writtenArguments(call)
  if (callee === null || handed.length === 0) return null
  const called = ruleTextWithout(callee, ({ id }) => id === part.past?.id)
  const typed = call.childForFieldName("type_arguments")
  const text = `${labelOf(part, held)}${called}${typed === null ? "" : ruleText(typed)}(${LEFT_OUT})`
  return { text: normalizeRuleText(text), parts: handed.map(whole) }
}

function cut(part: Part, statedByWalk: ReadonlySet<number>): Statement {
  const own = unwrapValue(heldBy(part.node))
  const parts: Part[] = []
  const written = ruleTextWithoutAny(part.node, (at) => {
    if (at.id === part.past?.id) return true
    const held = heldApart(at, part, statedByWalk) ?? heldIn(at, own)
    parts.push(...(held ?? []).map(whole))
    return held !== null
  })
  return { text: normalizeRuleText(`${part.label}${written}`), parts }
}

/** What stands in `at`, where `at` is a literal or a call that a text past its cut leaves out. */
function heldIn(at: Node, own: Node): readonly Node[] | null {
  if (at.type === "array" || at.type === "object") return writtenChildren(at)
  return at.type === "call_expression" && at.id !== own.id ? [at] : null
}

/** What `at` holds to be stated apart, where every text leaves `at` out; `null` where none does. */
function heldApart(
  at: Node,
  part: Part,
  statedByWalk: ReadonlySet<number>,
): readonly Node[] | null {
  if (statedByWalk.has(at.id)) return []
  switch (at.type) {
    case "class_body":
      return []
    case "statement_block":
      return returnedValues(at).map(throughParentheses).filter(isCall)
    case "object":
      return at.id === objectLiteralOf(heldBy(part.node))?.id || isHandedToBuild(at)
        ? writtenChildren(at)
        : null
    default:
      return null
  }
}

/** Whether a call is handed `object` for what a schema holds, not for how a check is made. */
function isHandedToBuild(object: Node): boolean {
  let around = parentOf(object)
  while (around !== null && objectLiteralOf(around) !== null) around = parentOf(around)
  const call = around?.type === "arguments" ? parentOf(around) : null
  return call?.type === "call_expression" && !isOptions(object, call)
}

/** Whether an object says how a check is made, `.email({ message: "…" })`, not what a schema holds. */
function isOptions(object: Node, call: Node): boolean {
  if (call.childForFieldName("function")?.type === "identifier") return false
  for (const node of walkDescendants(object)) if (READ_FROM_ELSEWHERE.has(node.type)) return false
  return true
}

const READ_FROM_ELSEWHERE: ReadonlySet<string> = new Set([
  "arrow_function",
  "class",
  "function_expression",
  "generator_function",
  "identifier",
  "method_definition",
  "shorthand_property_identifier",
  "this",
])

/** The value a pair or a spread holds; any other node is its own. */
function heldBy(node: Node): Node {
  if (node.type === "pair") return node.childForFieldName("value") ?? node
  return node.type === "spread_element" ? (writtenChildren(node)[0] ?? node) : node
}

/** What the part's text writes before `held`. */
function labelOf({ node, label }: Part, held: Node): string {
  if (node.id === held.id) return label
  const text = ruleTextWithout(node, ({ id }) => id === held.id)
  return `${label}${text.slice(0, -LEFT_OUT.length)}`
}
