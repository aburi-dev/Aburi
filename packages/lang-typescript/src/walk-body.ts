import { lastQnameSegment, makeRule } from "@aburi/core"
import { childrenBelow, Unread } from "@aburi/tree-sitter-support"
import type {
  AccessCandidate,
  BodyExtraction,
  CallCandidate,
  PassedReference,
  Rule,
  SymbolCandidate,
  WalkContext,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { accessesAt, accessesUnder } from "./accesses"
import {
  bodyNodesOf,
  firstNonCommentChild,
  functionBodyOf,
  throughParentheses,
  thrownValue,
} from "./ast-helpers"
import { isCallSite, isFunctionCallSite, readCall } from "./callee"
import {
  functionValuedField,
  heldFunctionBodies,
  isConstructorMember,
  memberSymbolSegment,
} from "./class-members"
import { containsEarlyExit, type ExitCalls, NO_EXIT_CALLS } from "./early-exit"
import { givenBy } from "./given"
import { objectEntryOf } from "./object-members"
import { markWrapped, passedReferences, referencesBeside, wrappedNames } from "./passed-references"
import {
  conditionText,
  isConciseBody,
  isTrivialExpr,
  LOOP_KINDS,
  ruleText,
  statesReturn,
  thrownText,
} from "./rules"
import { arrowReadingOf, isAwaitedTypedChain } from "./typed-tag"
import { dataHeldBy, declaredValueRules, objectEntryValueRules } from "./value-rules"

export function walkBody(symbol: SymbolCandidate<Node>, ctx: WalkContext<Node>): BodyExtraction {
  const bodies = bodyNodesOf(symbol)
  const walk: Walk = {
    rules: [],
    calls: [],
    passed: [],
    accesses: [],
    exitCalls: ctx.registry,
    bodies,
  }
  for (const { root, held } of nestedBodies(bodies)) {
    if (held.length === 0) visitRoot(root, walk)
    else visitHolding(root, holdingOf(root, held), walk)
  }
  const { rules, calls, accesses } = walk
  const passed = markWrapped([...walk.passed, ...referencesBeside(symbol)], symbol)
  rules.push(...declaredValueRules(symbol))
  const name = lastQnameSegment(symbol.name)
  accesses.push(...dataHeldBy(symbol).flatMap((value) => accessesUnder(value, name)))
  accesses.sort((a, b) => a.line - b.line)
  rules.sort((a, b) => a.line - b.line)
  calls.sort((a, b) => a.line - b.line)
  return { rules, calls, accesses, ...(passed.length === 0 ? {} : { passed }) }
}

interface Walk {
  readonly rules: Rule[]
  readonly calls: CallCandidate[]
  readonly passed: PassedReference[]
  readonly accesses: AccessCandidate[]
  readonly exitCalls: ExitCalls
  /** What the Symbol's own constants are declared in. */
  readonly bodies: readonly Node[]
}

interface NestedBodies {
  readonly root: Node
  readonly held: Node[]
}

// Two nodes of one tree either nest or do not meet, so ordered by where they start, a body is held
// by the last root it ends inside. Comparing ranges rather than walking up from every body keeps a
// `<module>` of many statements, or a const chaining many handlers, linear.
function nestedBodies(bodies: readonly Node[]): NestedBodies[] {
  const spans = bodies
    .map((node, order) => ({ node, order, start: node.startIndex, end: node.endIndex }))
    .sort((a, b) => a.start - b.start || b.end - a.end || a.order - b.order)
  const roots: (NestedBodies & { readonly end: number; readonly order: number })[] = []
  for (const { node, order, start, end } of spans) {
    const last = roots.at(-1)
    if (last !== undefined && start < last.end && node.id !== last.root.id) last.held.push(node)
    else roots.push({ root: node, held: [], end, order })
  }
  return roots.sort((a, b) => a.order - b.order)
}

interface Holding {
  readonly bodies: ReadonlyMap<number, Node>
  /** The held bodies' parameter lists, left to `visitRoot`, which reads their defaults with the body. */
  readonly parameterLists: ReadonlySet<number>
  /** Every node between the root and a body it holds. */
  readonly spine: ReadonlySet<number>
}

function holdingOf(root: Node, held: readonly Node[]): Holding {
  return {
    bodies: new Map(held.map((body) => [body.id, body])),
    parameterLists: new Set(held.flatMap((body) => parametersOf(body)?.id ?? [])),
    spine: spineTo(held, root),
  }
}

/** The ids of the nodes between `root` and what it holds, neither of them included. */
function spineTo(held: readonly Node[], root: Node): ReadonlySet<number> {
  const spine = new Set<number>()
  for (const { parent } of held) {
    for (let node = parent; node !== null; node = node.parent) {
      if (node.id === root.id || spine.has(node.id)) break
      spine.add(node.id)
    }
  }
  return spine
}

function visitRoot(body: Node, walk: Walk): void {
  const owner = body.type === "class_body" ? body.parent : null
  if (owner !== null) {
    visitOwnClassBody(owner, body, walk)
    return
  }
  if (body.type === "object") {
    visitOwnObjectBody(body, walk)
    return
  }
  const arrow = arrowReadingOf(body)
  if (arrow !== null) {
    visitArrowReading(body, arrow, walk)
    return
  }
  const parameters = parametersOf(body)
  if (parameters !== null) visitParameterDefaults(parameters, walk)
  if (isConciseBody(body)) visitConciseBody(body, walk)
  else visitNode(body, walk)
}

// A body held by another is read as a function of its own where it is written, so the calls on a
// line keep the order they are written in.
function visitHolding(root: Node, holding: Holding, walk: Walk): void {
  if (isCallSite(root)) recordCall(root, walk)
  const unread = new Unread(root.namedChildren)
  for (const node of unread) {
    if (holding.parameterLists.has(node.id)) continue
    const body = holding.bodies.get(node.id)
    if (body !== undefined) {
      visitRoot(body, walk)
    } else if (holding.spine.has(node.id)) {
      if (isCallSite(node)) recordCall(node, walk)
      unread.add(node.namedChildren)
    } else {
      visitNode(node, walk)
    }
  }
}

function parametersOf(body: Node): Node | null {
  return body.parent?.childForFieldName("parameters") ?? null
}

export function parameterDefaultsRecordAnything(body: Node): boolean {
  const parameters = parametersOf(body)
  if (parameters === null) return false
  // An exit call is itself a recorded call, so the answer does not depend on which calls exit.
  const walk: Walk = {
    rules: [],
    calls: [],
    passed: [],
    accesses: [],
    exitCalls: NO_EXIT_CALLS,
    bodies: [],
  }
  visitParameterDefaults(parameters, walk)
  return [walk.rules, walk.calls, walk.accesses].some((recorded) => recorded.length > 0)
}

function visitParameterDefaults(parameters: Node, walk: Walk): void {
  for (const parameter of parameters.namedChildren) {
    if (parameter === null) continue
    for (const part of parameter.namedChildren) {
      if (part !== null && part.type !== "decorator") visitNode(part, walk)
    }
  }
}

function visitOwnClassBody(classNode: Node, body: Node, walk: Walk): void {
  for (const member of body.namedChildren) {
    if (member === null) continue
    const memberBodies = memberBodiesSkippedHere(classNode, member)
    if (memberBodies.length === 0) {
      visitNode(member, walk)
      continue
    }
    const parameterLists = memberBodies.flatMap(
      (memberBody) => memberBody.parent?.childForFieldName("parameters") ?? [],
    )
    const field = member.type === "public_field_definition" ? member : null
    const value = field?.childForFieldName("value") ?? null
    const names = value === null ? [] : wrappedNames(value)
    visitExcluding(member, [...memberBodies, ...parameterLists], walk, idsOf(names))
    for (const parameters of parameterLists) visitParameterDecorators(parameters, walk)
  }
}

function visitOwnObjectBody(object: Node, walk: Walk): void {
  const unread = new Unread(object.namedChildren)
  for (const entry of unread) {
    const read = objectEntryOf(entry)
    if (read === null) {
      walk.rules.push(...objectEntryValueRules(entry))
      visitNode(entry, walk)
    } else if (read.object !== null) {
      visitExcluding(entry, [read.object], walk)
      unread.add(read.object.namedChildren)
    } else {
      const skipped = [functionBodyOf(read.fn), read.fn.childForFieldName("parameters")].filter(
        (node): node is Node => node !== null,
      )
      visitExcluding(entry, skipped, walk)
    }
  }
}

// A name of `unreadNames` is read, as a skipped body is, with the member it is written for.
function visitExcluding(
  root: Node,
  skipped: readonly Node[],
  walk: Walk,
  unreadNames: ReadonlySet<number> = NO_NODES,
): void {
  const spine = spineTo(skipped, root)
  const unread = new Unread(root.namedChildren)
  for (const node of unread) {
    if (skipped.some((s) => s.id === node.id)) continue
    if (!spine.has(node.id)) {
      visitNode(node, walk)
      continue
    }
    // Calls a skipped body sits under run on the owner; only the body waits for the member's call.
    if (isFunctionCallSite(node)) recordCall(node, walk, unreadNames)
    unread.add(node.namedChildren)
  }
}

function visitParameterDecorators(parameters: Node, walk: Walk): void {
  for (const parameter of parameters.namedChildren) {
    if (parameter === null) continue
    for (const part of parameter.namedChildren) {
      if (part !== null && part.type === "decorator") visitNode(part, walk)
    }
  }
}

function memberBodiesSkippedHere(classNode: Node, member: Node): Node[] {
  if (memberSymbolSegment(classNode, member) === null) return []
  if (isConstructorMember(member)) return []
  const held = functionValuedField(member)
  if (held !== null) return heldFunctionBodies(held)
  const body = member.childForFieldName("body")
  return body === null ? [] : [body]
}

function visitNode(root: Node, walk: Walk): void {
  const unread = new Unread<Visit>([{ node: root, walk }])
  for (const visit of unread) {
    // Read first, for a call's callee is climbed from and this notes the callee's parent.
    const parts = partsRead(visit)
    record(visit)
    unread.add(parts)
  }
}

/** A node still to be read, and what it is read into. */
interface Visit {
  readonly node: Node
  readonly walk: Walk
}

function record({ node, walk }: Visit): void {
  const loopKind = LOOP_KINDS.get(node.type)
  if (loopKind !== undefined) {
    const given = givenBy(walk.bodies, loopConditions(node))
    walk.rules.push(makeRule("loop", node, { loopKind, condition: loopHeader(node), given }))
    return
  }
  switch (node.type) {
    case "if_statement":
      recordIf(node, walk)
      return
    case "throw_statement": {
      const thrown = thrownValue(node)
      walk.rules.push(makeRule("throw", node, { what: thrown === null ? "" : thrownText(thrown) }))
      recordInside(node, walk)
      return
    }
    case "return_statement": {
      const value = returnedValue(node)
      if (value !== null && statesReturn(value)) {
        walk.rules.push(makeRule("return", node, { expr: ruleText(value) }))
      }
      // A trivial value is read no further, and makes no call.
      if (value !== null && isTrivialExpr(value)) walk.accesses.push(...accessesUnder(value))
      return
    }
    case "try_statement":
      walk.rules.push(makeRule("try", node))
      return
    case "switch_statement":
      walk.rules.push(
        makeRule("switch", node, {
          condition: switchCondition(node),
          given: givenBy(walk.bodies, present(switchedValue(node))),
        }),
      )
      return
    case "switch_case":
    case "switch_default":
      walk.rules.push(makeRule("case", node, { condition: caseLabel(node) }))
      return
    case "jsx_expression":
      walk.passed.push(...passedReferences(node))
      return
    default:
      if (isCallSite(node)) recordCall(node, walk)
      else walk.accesses.push(...accessesAt(node))
  }
}

/** What `node` holds that is read after it; what a `throw` holds is read with it. */
function partsRead({ node, walk }: Visit): Visit[] {
  switch (node.type) {
    case "throw_statement":
      return []
    case "return_statement": {
      const value = returnedValue(node)
      return value === null || isTrivialExpr(value) ? [] : [{ node: value, walk }]
    }
    case "try_statement": {
      const held = (field: string, into: Walk): Visit[] => {
        const part = node.childForFieldName(field)
        return part === null ? [] : [{ node: part, walk: into }]
      }
      const withheld: Walk = { ...walk, rules: [] }
      return [...held("body", walk), ...held("handler", withheld), ...held("finalizer", walk)]
    }
    default:
      return childrenBelow(node).map((child) => ({ node: child, walk }))
  }
}

function returnedValue(node: Node): Node | null {
  const written = firstNonCommentChild(node)
  return written === null ? null : throughParentheses(written)
}

function recordCall(node: Node, walk: Walk, unreadNames: ReadonlySet<number> = NO_NODES): void {
  const call = readCall(node)
  if (call !== null) walk.calls.push(call)
  walk.passed.push(...passedReferences(node, unreadNames))
}

const NO_NODES: ReadonlySet<number> = new Set()

function idsOf(nodes: readonly Node[]): ReadonlySet<number> {
  return new Set(nodes.map(({ id }) => id))
}

function recordInside(node: Node, walk: Walk): void {
  const unread = new Unread(childrenBelow(node))
  for (const part of unread) {
    if (isCallSite(part)) recordCall(part, walk)
    else walk.accesses.push(...accessesAt(part))
    unread.add(childrenBelow(part))
  }
}

function recordIf(node: Node, walk: Walk): void {
  const consequence = node.childForFieldName("consequence")
  const condition = node.childForFieldName("condition")
  if (condition === null) return
  const exits = consequence !== null && containsEarlyExit(consequence, walk.exitCalls)
  walk.rules.push(
    makeRule(exits ? "guard" : "branch", node, {
      condition: conditionText(condition),
      given: givenBy(walk.bodies, [condition]),
    }),
  )
}

function visitConciseBody(body: Node, walk: Walk): void {
  const value = throughParentheses(body)
  if (statesReturn(value)) {
    walk.rules.push(makeRule("return", body, { expr: ruleText(value) }))
  }
  visitNode(body, walk)
}

// The grammar ends the body before a typed tag's template and calls the arrow with it, so the body
// is the arrow and what follows it, from the arrow's own body on.
function visitArrowReading(top: Node, arrow: Node, walk: Walk): void {
  const body = arrow.childForFieldName("body") ?? top
  if (top.type !== "call_expression" || isAwaitedTypedChain(top)) {
    walk.rules.push(
      makeRule("return", body, { expr: ruleText(top, body.startIndex, top.endIndex) }),
    )
  }
  visitNode(top, walk)
}

// What a `for` header holds past its condition, an initializer and an update, decides as much of
// what the loop runs as the condition does, and so does what a `for…of` reads from.
function loopHeader(node: Node): string | null {
  const condition = node.childForFieldName("condition")
  if (node.type === "while_statement" || node.type === "do_statement") {
    return condition === null ? null : conditionText(condition)
  }
  let open: Node | null = null
  let close: Node | null = null
  let awaited = false
  for (const child of node.children) {
    if (child === null) continue
    if (child.type === "await" && open === null) awaited = true
    else if (child.type === "(" && open === null) open = child
    else if (child.type === ")") close = child
  }
  if (open === null || close === null || close.startIndex < open.endIndex) return null
  const header = ruleText(node, open.endIndex, close.startIndex)
  if (header.length === 0) return null
  return awaited ? `await ${header}` : header
}

// What a `for…of` reads from is data its body handles, and no condition.
function loopConditions(node: Node): Node[] {
  return present(node.childForFieldName("condition"))
}

function present(node: Node | null): Node[] {
  return node === null ? [] : [node]
}

function caseLabel(clause: Node): string {
  if (clause.type === "switch_default") return "default"
  const value = clause.childForFieldName("value")
  return value === null ? "" : ruleText(value)
}

function switchCondition(node: Node): string {
  const value = switchedValue(node)
  return value !== null ? conditionText(value) : ""
}

function switchedValue(node: Node): Node | null {
  return node.childForFieldName("value") ?? node.childForFieldName("condition")
}
