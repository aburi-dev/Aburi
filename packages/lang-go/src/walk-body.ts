import { type Descent, descend, makeRule } from "@aburi/core"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type {
  BodyExtraction,
  CallCandidate,
  PassedReference,
  Rule,
  SymbolCandidate,
  VocabRegistry,
  WalkContext,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { fieldChildren } from "./ast"
import { callsExit, isRecordedCall, readCall, readCallee } from "./calls"
import { declaredValueOf } from "./declarations"
import { passedReferences } from "./passed-references"
import { calledText, conditionText, isTrivialExpr, ruleText } from "./rules"
import { lookupName, scopesOf } from "./scopes"

/** What says whether a package's function never returns to its caller. */
export type ExitCalls = Pick<VocabRegistry, "isExitCall">

export function walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
  const walk: Walk = { rules: [], calls: [], passed: [], exitCalls: ctx.registry }
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    if (declaration.bodyNode !== null) descend(visitNode(declaration.bodyNode, walk))
  }
  walk.rules.push(...declaredValueRules(symbol))
  walk.rules.sort((a, b) => a.line - b.line)
  walk.calls.sort((a, b) => a.line - b.line)
  const { rules, calls, passed } = walk
  return passed.length === 0 ? { rules, calls } : { rules, calls, passed }
}

interface Walk {
  readonly rules: Rule[]
  readonly calls: CallCandidate[]
  readonly passed: PassedReference[]
  readonly exitCalls: ExitCalls
}

function* visitNode(node: Node, walk: Walk): Descent {
  recordNode(node, walk)
  for (const child of writtenChildren(node)) yield visitNode(child, walk)
}

function recordNode(node: Node, walk: Walk): void {
  switch (node.type) {
    case "if_statement":
      recordIf(node, walk)
      return
    case "return_statement":
      recordReturn(node, walk)
      return
    case "for_statement":
      walk.rules.push(makeRule("loop", node, { loopKind: "for", condition: forHeader(node) }))
      return
    case "expression_switch_statement":
    case "type_switch_statement":
    case "select_statement":
      walk.rules.push(makeRule("switch", node, { condition: switchCondition(node) }))
      return
    case "expression_case":
    case "type_case":
    case "communication_case":
    case "default_case":
      walk.rules.push(makeRule("case", node, { condition: caseLabel(node) }))
      return
    case "defer_statement":
      recordScheduled("defer", node, walk)
      return
    case "go_statement":
      recordScheduled("spawn", node, walk)
      return
    default:
      if (isRecordedCall(node)) recordCall(node, walk)
  }
}

// The call itself is recorded where it is written; the rule says when it runs.
function recordScheduled(when: "defer" | "spawn", statement: Node, walk: Walk): void {
  const [call] = writtenChildren(statement)
  walk.rules.push(makeRule(when, statement, { expr: call === undefined ? "" : calledText(call) }))
}

function recordCall(node: Node, walk: Walk): void {
  const call = readCall(node)
  if (call === null) return
  walk.calls.push(call)
  walk.passed.push(...passedReferences(node))
  const panicked = panickedValue(node)
  if (panicked !== undefined) {
    walk.rules.push(makeRule("throw", node, { what: panicked === null ? "" : ruleText(panicked) }))
  }
}

// `panic(v)` through the builtin, which no declaration of the file shadows; undefined for any other call.
function panickedValue(call: Node): Node | null | undefined {
  const callee = readCallee(call)
  const head = callee?.head
  if (callee?.segments.length !== 1 || head === null || head === undefined) return undefined
  if (head.text !== "panic") return undefined
  if (lookupName(scopesOf(call.tree), head, head.text).where !== "unbound") return undefined
  const args = call.childForFieldName("arguments")
  return (args === null ? undefined : writtenChildren(args)[0]) ?? null
}

function recordIf(node: Node, walk: Walk): void {
  const condition = node.childForFieldName("condition")
  const consequence = node.childForFieldName("consequence")
  if (condition === null) return
  const exits = consequence !== null && containsEarlyExit(consequence, walk.exitCalls)
  walk.rules.push(
    makeRule(exits ? "guard" : "branch", node, {
      condition: withInitializer(node, conditionText(condition)),
    }),
  )
}

// `if v, ok := m[k]; ok` decides on what its initializer assigns, so the rule reads both.
function withInitializer(node: Node, text: string): string {
  const initializer = node.childForFieldName("initializer")
  if (initializer === null) return text
  const init = ruleText(initializer)
  return text === "" ? init : `${init}; ${text}`
}

function switchCondition(node: Node): string {
  if (node.type === "select_statement") return ""
  if (node.type === "type_switch_statement") {
    const value = node.childForFieldName("value")
    const alias = node.childForFieldName("alias")
    if (value === null) return withInitializer(node, "")
    const asserted = `${conditionText(value)}.(type)`
    return withInitializer(node, alias === null ? asserted : `${ruleText(alias)} := ${asserted}`)
  }
  const value = node.childForFieldName("value")
  return withInitializer(node, value === null ? "" : conditionText(value))
}

function caseLabel(clause: Node): string {
  switch (clause.type) {
    case "default_case":
      return "default"
    case "expression_case": {
      const value = clause.childForFieldName("value")
      return value === null ? "" : ruleText(value)
    }
    case "type_case":
      return fieldChildren(clause, "type")
        .map((type) => ruleText(type))
        .join(", ")
    case "communication_case": {
      const communication = clause.childForFieldName("communication")
      return communication === null ? "" : ruleText(communication)
    }
    default:
      throw new Error(`a ${clause.type} is no case clause`)
  }
}

function forHeader(node: Node): string | null {
  const body = node.childForFieldName("body")
  const [first] = writtenChildren(node)
  if (first === undefined || first.id === body?.id) return null
  return first.type === "for_clause" ? forClauseText(first) : conditionText(first)
}

// `for i := 0; i < n; i++` keeps both semicolons where a part is left out: `for ; i < n; `.
function forClauseText(clause: Node): string {
  const part = (field: string): string => {
    const node = clause.childForFieldName(field)
    return node === null ? "" : ruleText(node)
  }
  return `${part("initializer")}; ${part("condition")}; ${part("update")}`.trim()
}

function recordReturn(node: Node, walk: Walk): void {
  const [written] = writtenChildren(node)
  if (written === undefined) return
  const values = written.type === "expression_list" ? writtenChildren(written) : [written]
  const [only, ...more] = values
  const lone = more.length === 0 && only !== undefined ? throughParentheses(only) : null
  if ((lone === null || !isRecordedCall(lone)) && !isTrivialExpr(written)) {
    walk.rules.push(makeRule("return", node, { expr: ruleText(written) }))
  }
}

/**
 * Whether the block can leave the flow it is written in: through `return`, `goto`, a call that
 * never returns, a labelled `break` or `continue`, or one whose loop, `switch` or `select` is
 * outside the block. A function literal in it runs none of its body there.
 */
export function containsEarlyExit(block: Node, exitCalls: ExitCalls): boolean {
  const unread = new Unread<Reached>([{ node: block, inLoop: false, inBreakable: false }])
  for (const at of unread) {
    if (leaves(at, exitCalls)) return true
    const { node } = at
    if (node.type === "func_literal") continue
    const loops = node.type === "for_statement"
    const inLoop = at.inLoop || loops
    const inBreakable = at.inBreakable || loops || BREAKABLE.has(node.type)
    unread.add(writtenChildren(node).map((child) => ({ node: child, inLoop, inBreakable })))
  }
  return false
}

/** A node of the block, and what a bare `break` or `continue` written there would stay inside. */
interface Reached {
  readonly node: Node
  readonly inLoop: boolean
  readonly inBreakable: boolean
}

function leaves({ node, inLoop, inBreakable }: Reached, exitCalls: ExitCalls): boolean {
  switch (node.type) {
    case "return_statement":
    case "goto_statement":
      return true
    case "break_statement":
      return isLabelled(node) || !inBreakable
    case "continue_statement":
      return isLabelled(node) || !inLoop
    case "call_expression":
      return callsExit(node, exitCalls)
    default:
      return false
  }
}

const BREAKABLE: ReadonlySet<string> = new Set([
  "expression_switch_statement",
  "type_switch_statement",
  "select_statement",
])

function isLabelled(statement: Node): boolean {
  return writtenChildren(statement).some((child) => child.type === "label_name")
}

// A constant's or a variable's value that runs no code is a rule of the declaration.
function declaredValueRules(symbol: SymbolCandidate<Node>): Rule[] {
  if (symbol.kind !== "const" && symbol.kind !== "variable") return []
  if (symbol.bodyNode !== null) return []
  const declared = declaredValueOf(symbol.fullNode, symbol.name)
  if (declared === null) return []
  return [
    makeRule("value", symbol.fullNode, {
      expr: ruleText(
        declared.value,
        declared.value.startIndex,
        declared.value.endIndex,
        declared.iota,
      ),
    }),
  ]
}
