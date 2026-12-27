import { type Descent, descend, MODULE_SCOPE_QNAME, makeRule } from "@aburi/core"
import { SCOPE_TYPES } from "@aburi/python-support"
import {
  childrenBelow,
  throughParentheses,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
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
import { callsExit, isRecordedCall, readCall } from "./calls"
import { isMemberDeclaration, isModuleDeclaration } from "./declarations"
import { dataOf } from "./held-literals"
import { passedReferences } from "./passed-references"
import { conditionText, isTrivialExpr, ruleText } from "./rules"
import { assignedValue } from "./scopes"

/** What says whether a module's export never returns to its caller. */
export type ExitCalls = Pick<VocabRegistry, "isExitCall">

export const NO_EXIT_CALLS: ExitCalls = { isExitCall: () => false }

export function walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
  const walk: Walk = {
    rules: [],
    calls: [],
    passed: [],
    exitCalls: ctx.registry,
    skip: skipFor(symbol),
  }
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    walkDeclaration(declaration.fullNode, declaration.bodyNode, walk)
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
  /** A statement another Symbol declares, which this one's walk passes over. */
  readonly skip: (statement: Node) => boolean
}

function skipFor(symbol: SymbolCandidate<Node>): (statement: Node) => boolean {
  if (symbol.name === MODULE_SCOPE_QNAME) return isModuleDeclaration
  if (symbol.fullNode.type === "class_definition") return isMemberDeclaration
  return () => false
}

function walkDeclaration(fullNode: Node, bodyNode: Node | null, walk: Walk): void {
  switch (fullNode.type) {
    case "function_definition": {
      const parameters = fullNode.childForFieldName("parameters")
      if (parameters !== null) descend(visitNode(parameters, walk))
      if (bodyNode !== null) descend(visitNode(bodyNode, walk))
      return
    }
    case "lambda": {
      const parameters = fullNode.childForFieldName("parameters")
      if (parameters !== null) descend(visitNode(parameters, walk))
      if (bodyNode === null) return
      recordGivenBack(bodyNode, bodyNode, walk)
      descend(visitNode(bodyNode, walk))
      return
    }
    default:
      if (bodyNode !== null) descend(visitNode(bodyNode, walk))
  }
}

function* visitNode(node: Node, walk: Walk): Descent {
  if (walk.skip(node)) return
  switch (node.type) {
    case "try_statement":
      walk.rules.push(makeRule("try", node))
      yield visitTry(node, walk)
      return
    case "match_statement":
      yield visitMatch(node, walk)
      return
    default:
      recordNode(node, walk)
      for (const child of childrenBelow(node)) yield visitNode(child, walk)
  }
}

function recordNode(node: Node, walk: Walk): void {
  switch (node.type) {
    case "if_statement":
    case "elif_clause":
      recordCondition(node, walk)
      return
    case "raise_statement": {
      const raised = raisedValue(node)
      walk.rules.push(makeRule("throw", node, { what: raised === null ? "" : ruleText(raised) }))
      return
    }
    case "return_statement": {
      const [written] = writtenChildren(node)
      if (written !== undefined) recordGivenBack(node, written, walk)
      return
    }
    case "for_statement":
      walk.rules.push(makeRule("loop", node, { loopKind: "for", condition: forHeader(node) }))
      return
    case "while_statement": {
      const condition = node.childForFieldName("condition")
      walk.rules.push(
        makeRule("loop", node, {
          loopKind: "while",
          condition: condition === null ? null : conditionText(condition),
        }),
      )
      return
    }
    case "assert_statement": {
      const [test] = writtenChildren(node)
      if (test !== undefined) {
        walk.rules.push(makeRule("guard", node, { condition: `assert ${conditionText(test)}` }))
      }
      return
    }
    default:
      if (isRecordedCall(node)) recordCall(node, walk)
  }
}

function recordCall(node: Node, walk: Walk): void {
  const call = readCall(node)
  if (call !== null) walk.calls.push(call)
  walk.passed.push(...passedReferences(node))
}

function recordCondition(node: Node, walk: Walk): void {
  const condition = node.childForFieldName("condition")
  const consequence = node.childForFieldName("consequence")
  if (condition === null) return
  const exits = consequence !== null && containsEarlyExit(consequence, walk.exitCalls)
  walk.rules.push(
    makeRule(exits ? "guard" : "branch", node, { condition: conditionText(condition) }),
  )
}

// What a `return` gives back, or a lambda's body, which is the value it gives back.
function recordGivenBack(at: Node, written: Node, walk: Walk): void {
  const value = throughParentheses(written)
  if (value.type === "call" || isTrivialExpr(value)) return
  walk.rules.push(makeRule("return", at, { expr: ruleText(value) }))
}

// A handler runs only when the body raised, so what it decides is no rule of the flow; what it
// calls, it still calls.
function* visitTry(node: Node, walk: Walk): Descent {
  const withheld: Walk = { ...walk, rules: [] }
  for (const child of writtenChildren(node)) {
    yield visitNode(
      child,
      child.type === "except_clause" || child.type === "except_group_clause" ? withheld : walk,
    )
  }
}

function* visitMatch(node: Node, walk: Walk): Descent {
  const subject = node.childForFieldName("subject")
  walk.rules.push(
    makeRule("match", node, { condition: subject === null ? "" : conditionText(subject) }),
  )
  for (const child of writtenChildren(node)) {
    if (child.type !== "block") {
      yield visitNode(child, walk)
      continue
    }
    for (const clause of writtenChildren(child)) {
      if (clause.type !== "case_clause") {
        yield visitNode(clause, walk)
        continue
      }
      walk.rules.push(makeRule("case", clause, { condition: caseLabel(clause) }))
      for (const part of writtenChildren(clause)) {
        if (part.type !== "case_pattern") yield visitNode(part, walk)
      }
    }
  }
}

function caseLabel(clause: Node): string {
  const patterns = writtenChildren(clause).filter((child) => child.type === "case_pattern")
  const first = patterns[0]
  const last = patterns.at(-1)
  if (first === undefined || last === undefined) return ""
  const pattern = ruleText(clause, first.startIndex, last.endIndex)
  const guard = clause.childForFieldName("guard")
  const test = guard === null ? undefined : writtenChildren(guard)[0]
  return test === undefined ? pattern : `${pattern} if ${conditionText(test)}`
}

function forHeader(node: Node): string | null {
  const left = node.childForFieldName("left")
  const right = node.childForFieldName("right")
  if (left === null || right === null) return null
  const header = ruleText(node, left.startIndex, right.endIndex)
  return node.child(0)?.type === "async" ? `async ${header}` : header
}

function raisedValue(statement: Node): Node | null {
  const cause = statement.childForFieldName("cause")
  const [raised] = writtenChildren(statement).filter((child) => child.id !== cause?.id)
  return raised ?? null
}

/**
 * Whether the block can leave the flow it is written in: through `raise`, `return`, a call that
 * never returns, or a `break` or `continue` of a loop around it. A definition inside it runs none of
 * its own body.
 */
export function containsEarlyExit(block: Node, exitCalls: ExitCalls): boolean {
  const unread = new Unread([{ node: block, inLoop: false }])
  for (const { node, inLoop } of unread) {
    if (leaves(node, inLoop, exitCalls)) return true
    if (SCOPE_TYPES.has(node.type)) continue
    const loops = node.type === "for_statement" || node.type === "while_statement"
    unread.add(
      writtenChildren(node).map((child) => ({
        node: child,
        // A loop's `else` runs after the loop ends, so a `break` there leaves the loop around it.
        inLoop: inLoop || (loops && child.type !== "else_clause"),
      })),
    )
  }
  return false
}

function leaves(node: Node, inLoop: boolean, exitCalls: ExitCalls): boolean {
  switch (node.type) {
    case "raise_statement":
    case "return_statement":
      return true
    case "break_statement":
    case "continue_statement":
      return !inLoop
    case "call":
      return callsExit(node, exitCalls)
    default:
      return false
  }
}

function declaredValueRules(symbol: SymbolCandidate<Node>): Rule[] {
  if (symbol.kind === "enum") {
    return [symbol, ...(symbol.mergedDeclarations ?? [])].flatMap((declaration) =>
      enumMemberRules(declaration.bodyNode),
    )
  }
  if (symbol.kind !== "variable" && symbol.kind !== "const") return []
  const name = symbol.name
  return [symbol, ...(symbol.mergedDeclarations ?? [])].flatMap((declaration) => {
    const value = assignedValueOf(declaration.fullNode, name)
    if (value === null) return []
    return dataOf(value).map((data) => makeRule("value", data, { expr: ruleText(data) }))
  })
}

function enumMemberRules(body: Node | null): Rule[] {
  if (body === null) return []
  return writtenChildren(body).flatMap((statement) => {
    const [assignment] = writtenChildren(statement)
    if (statement.type !== "expression_statement" || assignment?.type !== "assignment") return []
    if (assignment.childForFieldName("left")?.type !== "identifier") return []
    if (assignment.childForFieldName("right") === null) return []
    return [makeRule("value", statement, { expr: ruleText(statement) })]
  })
}

/** The value a statement assigns to `name`, through a chain `a = b = v`. */
export function assignedValueOf(statement: Node, name: string): Node | null {
  const [assignment] =
    statement.type === "expression_statement" ? writtenChildren(statement) : [statement]
  if (assignment?.type !== "assignment") return null
  for (
    let at: Node | null = assignment;
    at?.type === "assignment";
    at = at.childForFieldName("right")
  ) {
    if (at.childForFieldName("left")?.text !== name) continue
    const right = at.childForFieldName("right")
    return right === null ? null : assignedValue(right)
  }
  return null
}
