import { MODULE_SCOPE_QNAME } from "@aburi/core"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type {
  BodyExtraction,
  CallCandidate,
  Rule,
  SymbolCandidate,
  VocabRegistry,
  WalkContext,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { callsExit, isRecordedCall, readCall } from "./calls"
import { holdsValue, isMemberDeclaration, isModuleDeclaration } from "./declarations"
import { conditionText, isTrivialExpr, makeRule, ruleText } from "./rules"
import { assignedValue } from "./scopes"

/** What says whether a module's export never returns to its caller. */
export type ExitCalls = Pick<VocabRegistry, "isExitCall">

export const NO_EXIT_CALLS: ExitCalls = { isExitCall: () => false }

export function walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
  const walk: Walk = { rules: [], calls: [], exitCalls: ctx.registry, skip: skipFor(symbol) }
  for (const declaration of [symbol, ...(symbol.mergedDeclarations ?? [])]) {
    walkDeclaration(declaration.fullNode, declaration.bodyNode, walk)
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
      if (parameters !== null) visitNode(parameters, walk)
      if (bodyNode !== null) visitNode(bodyNode, walk)
      return
    }
    case "lambda": {
      const parameters = fullNode.childForFieldName("parameters")
      if (parameters !== null) visitNode(parameters, walk)
      if (bodyNode !== null) visitConciseBody(bodyNode, walk)
      return
    }
    default:
      if (bodyNode !== null) visitNode(bodyNode, walk)
  }
}

function visitNode(node: Node, walk: Walk): void {
  if (walk.skip(node)) return
  switch (node.type) {
    case "if_statement":
      visitIf(node, walk)
      return
    case "raise_statement": {
      const raised = raisedValue(node)
      walk.rules.push(makeRule("throw", node, { what: raised === null ? null : ruleText(raised) }))
      visitChildren(node, walk)
      return
    }
    case "return_statement":
      visitReturn(node, walk)
      return
    case "for_statement":
      walk.rules.push(makeRule("loop", node, { loopKind: "for", condition: forHeader(node) }))
      visitChildren(node, walk)
      return
    case "while_statement": {
      const condition = node.childForFieldName("condition")
      walk.rules.push(
        makeRule("loop", node, {
          loopKind: "while",
          condition: condition === null ? null : conditionText(condition),
        }),
      )
      visitChildren(node, walk)
      return
    }
    case "try_statement":
      walk.rules.push(makeRule("try", node))
      visitTry(node, walk)
      return
    case "match_statement":
      visitMatch(node, walk)
      return
    case "assert_statement": {
      const [test] = writtenChildren(node)
      if (test !== undefined) {
        walk.rules.push(makeRule("guard", node, { condition: `assert ${conditionText(test)}` }))
      }
      visitChildren(node, walk)
      return
    }
    default:
      if (isRecordedCall(node)) recordCall(node, walk)
      visitChildren(node, walk)
  }
}

function visitChildren(node: Node, walk: Walk): void {
  for (const child of writtenChildren(node)) visitNode(child, walk)
}

function recordCall(node: Node, walk: Walk): void {
  const call = readCall(node)
  if (call !== null) walk.calls.push(call)
}

function visitIf(node: Node, walk: Walk): void {
  pushCondition(
    node,
    node.childForFieldName("condition"),
    node.childForFieldName("consequence"),
    walk,
  )
  for (const child of writtenChildren(node)) {
    if (child.type !== "elif_clause") {
      visitNode(child, walk)
      continue
    }
    pushCondition(
      child,
      child.childForFieldName("condition"),
      child.childForFieldName("consequence"),
      walk,
    )
    visitChildren(child, walk)
  }
}

function pushCondition(
  at: Node,
  condition: Node | null,
  consequence: Node | null,
  walk: Walk,
): void {
  if (condition === null) return
  const exits = consequence !== null && containsEarlyExit(consequence, walk.exitCalls)
  walk.rules.push(makeRule(exits ? "guard" : "branch", at, { condition: conditionText(condition) }))
}

function visitReturn(node: Node, walk: Walk): void {
  const [written] = writtenChildren(node)
  if (written === undefined) return
  const value = throughParentheses(written)
  if (value.type !== "call" && !isTrivialExpr(value)) {
    walk.rules.push(makeRule("return", node, { expr: ruleText(value) }))
  }
  visitNode(written, walk)
}

function visitConciseBody(body: Node, walk: Walk): void {
  const value = throughParentheses(body)
  if (value.type !== "call" && !isTrivialExpr(value)) {
    walk.rules.push(makeRule("return", body, { expr: ruleText(value) }))
  }
  visitNode(body, walk)
}

// A handler runs only when the body raised, so what it decides is no rule of the flow; what it
// calls, it still calls.
function visitTry(node: Node, walk: Walk): void {
  const withheld: Walk = { ...walk, rules: [] }
  for (const child of writtenChildren(node)) {
    visitNode(
      child,
      child.type === "except_clause" || child.type === "except_group_clause" ? withheld : walk,
    )
  }
}

function visitMatch(node: Node, walk: Walk): void {
  const subject = node.childForFieldName("subject")
  walk.rules.push(
    makeRule("match", node, { condition: subject === null ? null : conditionText(subject) }),
  )
  for (const child of writtenChildren(node)) {
    if (child.type !== "block") {
      visitNode(child, walk)
      continue
    }
    for (const clause of writtenChildren(child)) {
      if (clause.type !== "case_clause") {
        visitNode(clause, walk)
        continue
      }
      walk.rules.push(makeRule("case", clause, { condition: caseLabel(clause) }))
      for (const part of writtenChildren(clause)) {
        if (part.type !== "case_pattern") visitNode(part, walk)
      }
    }
  }
}

function caseLabel(clause: Node): string | null {
  const patterns = writtenChildren(clause).filter((child) => child.type === "case_pattern")
  const first = patterns[0]
  const last = patterns.at(-1)
  if (first === undefined || last === undefined) return null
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
  return exitsFrom(block, false, exitCalls)
}

function exitsFrom(node: Node, inLoop: boolean, exitCalls: ExitCalls): boolean {
  switch (node.type) {
    case "raise_statement":
    case "return_statement":
      return true
    case "break_statement":
    case "continue_statement":
      return !inLoop
    case "function_definition":
    case "class_definition":
    case "lambda":
      return false
    case "call":
      if (callsExit(node, exitCalls)) return true
      break
  }
  const loop = node.type === "for_statement" || node.type === "while_statement"
  return writtenChildren(node).some((child) => {
    // A loop's `else` runs after the loop ends, so a `break` there leaves the loop around it.
    const inner = loop && child.type !== "else_clause" ? true : inLoop
    return exitsFrom(child, inner, exitCalls)
  })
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
    if (declaration.bodyNode !== null) return []
    const value = assignedValueOf(declaration.fullNode, name)
    return value === null || !holdsValue(value)
      ? []
      : [makeRule("value", value, { expr: ruleText(value) })]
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
