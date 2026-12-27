import { type Descent, descend, makeRule, normalizeRuleText } from "@aburi/core"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type {
  BodyExtraction,
  CallCandidate,
  Rule,
  SymbolCandidate,
  VocabRegistry,
  WalkContext,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { tailOf, WILDCARD } from "./ast"
import { callsExit, isRecordedCall, panickingMacro, readCall } from "./calls"
import { givenBy } from "./given"
import { dataOf } from "./held-literals"
import { armsOf, inVariantOrder, isUnordered } from "./matches"
import { conditionText, isTrivialExpr, propagationText, RULE_TEXT_READ, ruleText } from "./rules"
import { comparedText, macroTokensOf, tokenArguments, tokensText } from "./tokens"
import { pathSegments } from "./types"

/** What says whether a crate's function never returns to its caller. */
export type ExitCalls = Pick<VocabRegistry, "isExitCall">

export function walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
  const walk: Walk = { rules: [], calls: [], exitCalls: ctx.registry, tails: new Set() }
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    const body = declaration.bodyNode
    if (body === null) continue
    if (body.type === "block") for (const tail of valueTails(tailOf(body))) walk.tails.add(tail.id)
    descend(visitNode(body, walk))
  }
  walk.rules.push(...declaredValueRules(symbol))
  walk.rules.sort((a, b) => a.line - b.line)
  walk.calls.sort((a, b) => a.line - b.line)
  return { rules: walk.rules, calls: walk.calls }
}

interface Walk {
  readonly rules: Rule[]
  readonly calls: CallCandidate[]
  readonly exitCalls: ExitCalls
  /** The expressions whose value the function gives back without a `return`. */
  readonly tails: Set<number>
}

/**
 * The expressions a block's value comes from: the expression itself, or for an `if` and a `match`
 * the value each branch or arm gives, as `match` in a function's tail gives back its arm's.
 */
function valueTails(expression: Node | null): Node[] {
  const tails: Node[] = []
  const unread = new Unread(expression === null ? [] : [expression])
  for (const at of unread) {
    const node = throughParentheses(at)
    const branches = branchTails(node)
    if (branches === null) tails.push(node)
    else unread.add(branches.filter((branch) => branch !== null))
  }
  return tails
}

// What each way through a branching expression gives back; null for an expression that is a value.
function branchTails(node: Node): (Node | null)[] | null {
  switch (node.type) {
    case "if_expression": {
      const alternative = node.childForFieldName("alternative")
      const [otherwise] = alternative === null ? [] : writtenChildren(alternative)
      return [
        tailOf(node.childForFieldName("consequence")),
        otherwise?.type === "block" ? tailOf(otherwise) : (otherwise ?? null),
      ]
    }
    case "match_expression":
      return armsOf(node).map(({ arm }) => {
        const value = arm.childForFieldName("value")
        return value?.type === "block" ? tailOf(value) : value
      })
    case "block":
      return [tailOf(node)]
    case "unsafe_block":
      return [tailOf(writtenChildren(node)[0] ?? null)]
    case "loop_expression":
    case "return_expression":
      return []
    default:
      return null
  }
}

function* visitNode(node: Node, walk: Walk): Descent {
  if (walk.tails.has(node.id)) recordTail(node, walk)
  if (node.type === "match_expression") {
    yield visitMatch(node, walk)
    return
  }
  if (DECLARES_IN_BODY.has(node.type)) return
  recordNode(node, walk)
  for (const child of writtenChildren(node)) yield visitNode(child, walk)
  if (node.type === "try_expression") recordPropagation(node, walk)
}

// A type, a trait or a module written in a body declares no code the body runs.
const DECLARES_IN_BODY: ReadonlySet<string> = new Set([
  "impl_item",
  "trait_item",
  "struct_item",
  "enum_item",
  "mod_item",
])

function recordNode(node: Node, walk: Walk): void {
  switch (node.type) {
    case "if_expression":
      recordIf(node, walk)
      return
    case "return_expression":
      recordReturn(node, walk)
      return
    case "let_declaration":
      recordLet(node, walk)
      return
    case "for_expression": {
      const pattern = node.childForFieldName("pattern")
      const value = node.childForFieldName("value")
      const header =
        pattern === null || value === null
          ? null
          : ruleText(node, pattern.startIndex, value.endIndex)
      walk.rules.push(makeRule("loop", node, { loopKind: "for", condition: header }))
      return
    }
    case "while_expression": {
      const condition = node.childForFieldName("condition")
      walk.rules.push(
        makeRule("loop", node, {
          loopKind: "while",
          condition: condition === null ? null : conditionText(condition),
          given: givenBy(condition),
        }),
      )
      return
    }
    case "loop_expression":
      walk.rules.push(makeRule("loop", node, { loopKind: "while" }))
      return
    default:
      if (isRecordedCall(node)) recordCall(node, walk)
  }
}

// Read once what the `?` is written on is, and at its own line: a chain may write one on each.
function recordPropagation(node: Node, walk: Walk): void {
  const mark = node.children.at(-1) ?? node
  walk.rules.push(makeRule("propagate", mark, { expr: propagationText(node) }))
}

// A value given back as a function's tail is read as `return` would read it.
function recordTail(node: Node, walk: Walk): void {
  const lone = isRecordedCall(throughCalledWrappers(node))
  if (!lone && !isTrivialExpr(node))
    walk.rules.push(makeRule("return", node, { expr: ruleText(node) }))
}

// `f()?` and `f().await` give back what the call does.
function throughCalledWrappers(written: Node): Node {
  let node = throughParentheses(written)
  while (node.type === "try_expression" || node.type === "await_expression") {
    const [inner] = writtenChildren(node)
    if (inner === undefined) return node
    node = throughParentheses(inner)
  }
  return node
}

function recordCall(node: Node, walk: Walk): void {
  const call = readCall(node)
  if (call === null) return
  walk.calls.push(call)
  if (node.type !== "macro_invocation") return
  if (panickingMacro(node) !== null) {
    walk.rules.push(makeRule("throw", node, { what: macroInput(node) }))
    return
  }
  const asserted = pathSegments(node.childForFieldName("macro"))?.at(-1)
  const relation = asserted === undefined ? undefined : ASSERTING_MACROS.get(asserted)
  if (relation !== undefined) {
    walk.rules.push(makeRule("guard", node, { condition: assertedCondition(node, relation) }))
  }
}

// What each macro asserts of its arguments: that the first holds, or how the first two compare.
const ASSERTING_MACROS: ReadonlyMap<string, "holds" | "==" | "!="> = new Map([
  ["assert", "holds"],
  ["assert_eq", "=="],
  ["assert_ne", "!="],
  ["debug_assert", "holds"],
  ["debug_assert_eq", "=="],
  ["debug_assert_ne", "!="],
])

// What an `if` would be written to say: `assert_eq!(total, 0)` asserts `total == 0`.
function assertedCondition(call: Node, relation: "holds" | "==" | "!="): string {
  const tree = macroTokensOf(call)
  const [left, right] = tree === null ? [] : tokenArguments(tree)
  if (tree === null || left === undefined) return ""
  if (relation === "holds" || right === undefined) {
    return normalizeRuleText(tokensText(tree, left, RULE_TEXT_READ))
  }
  const [compared, to] = [left, right].map((run) => comparedText(tree, run, RULE_TEXT_READ))
  return normalizeRuleText(`${compared} ${relation} ${to}`)
}

function macroInput(call: Node): string {
  const tree = macroTokensOf(call)
  if (tree === null) return ""
  return normalizeRuleText(tokensText(tree, tokenArguments(tree).flat(), RULE_TEXT_READ))
}

function recordIf(node: Node, walk: Walk): void {
  const condition = node.childForFieldName("condition")
  const consequence = node.childForFieldName("consequence")
  if (condition === null) return
  const exits = consequence !== null && containsEarlyExit(consequence, walk.exitCalls)
  walk.rules.push(
    makeRule(exits ? "guard" : "branch", node, {
      condition: conditionText(condition),
      given: givenBy(condition),
    }),
  )
}

// `let Some(x) = v else { … }` leaves the flow where the pattern does not match: the language
// requires its `else` to.
function recordLet(node: Node, walk: Walk): void {
  const alternative = node.childForFieldName("alternative")
  const value = node.childForFieldName("value")
  if (alternative === null || value === null) return
  walk.rules.push(
    makeRule("guard", node, {
      condition: ruleText(node, node.startIndex, value.endIndex),
      given: givenBy(value),
    }),
  )
}

/**
 * A `match` is a rule on what it matches, then one for each arm, its pattern and its guard. When
 * no arm's position decides which arm runs, the arms are read in variant order, each with what it
 * holds, and every rule, the scrutinee's among them, is at the match's line: neither moving an arm
 * nor where a line breaks moves what the rules say.
 */
function* visitMatch(node: Node, walk: Walk): Descent {
  const value = node.childForFieldName("value")
  const from = walk.rules.length
  walk.rules.push(
    makeRule("match", node, {
      condition: value === null ? "" : conditionText(value),
      given: givenBy(value),
    }),
  )
  if (value !== null) yield visitNode(value, walk)
  const arms = armsOf(node)
  const unordered = isUnordered(arms)
  for (const { arm, pattern, guard } of unordered ? inVariantOrder(arms) : arms) {
    const written = pattern === null ? WILDCARD : ruleText(pattern)
    const label = guard === null ? written : `${written} if ${conditionText(guard)}`
    walk.rules.push(makeRule("case", arm, { condition: label }))
    for (const child of writtenChildren(arm)) {
      if (child.type === "match_pattern" && guard !== null) yield visitNode(guard, walk)
      else if (child.type !== "match_pattern") yield visitNode(child, walk)
    }
  }
  if (!unordered) return
  for (let at = from; at < walk.rules.length; at++) {
    const rule = walk.rules[at]
    if (rule !== undefined) walk.rules[at] = { ...rule, line: node.startPosition.row + 1 }
  }
}

function recordReturn(node: Node, walk: Walk): void {
  const [written] = writtenChildren(node)
  if (written === undefined) return
  if (!isRecordedCall(throughCalledWrappers(written)) && !isTrivialExpr(written)) {
    walk.rules.push(makeRule("return", node, { expr: ruleText(written) }))
  }
}

/**
 * Whether the block can leave the flow it is written in: through `return`, a panic, a call that
 * never returns, a labelled `break` or `continue`, or one whose loop is outside the block. A
 * closure or an `async` block in it runs none of its body there.
 */
export function containsEarlyExit(block: Node, exitCalls: ExitCalls): boolean {
  const unread = new Unread([{ node: block, inLoop: false }])
  for (const { node, inLoop } of unread) {
    if (leaves(node, inLoop, exitCalls)) return true
    if (RUNS_LATER.has(node.type)) continue
    const inner = inLoop || LOOPS.has(node.type)
    unread.add(writtenChildren(node).map((child) => ({ node: child, inLoop: inner })))
  }
  return false
}

function leaves(node: Node, inLoop: boolean, exitCalls: ExitCalls): boolean {
  switch (node.type) {
    case "return_expression":
      return true
    case "break_expression":
    case "continue_expression":
      return isLabelled(node) || !inLoop
    case "call_expression":
    case "macro_invocation":
      return callsExit(node, exitCalls)
    default:
      return false
  }
}

const RUNS_LATER: ReadonlySet<string> = new Set([
  "closure_expression",
  "async_block",
  "function_item",
])

const LOOPS: ReadonlySet<string> = new Set([
  "for_expression",
  "while_expression",
  "loop_expression",
])

function isLabelled(statement: Node): boolean {
  return writtenChildren(statement).some((child) => child.type === "label")
}

// What a constant or a static holds that runs no code is a rule of the declaration.
function declaredValueRules(symbol: SymbolCandidate<Node>): Rule[] {
  if (symbol.kind !== "const" && symbol.kind !== "variable") return []
  const value = symbol.fullNode.childForFieldName("value")
  if (value === null) return []
  return dataOf(value).map((data) =>
    makeRule("value", data === value ? symbol.fullNode : data, { expr: ruleText(data) }),
  )
}
