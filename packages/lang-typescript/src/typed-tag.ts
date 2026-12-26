import {
  calledNode,
  prefixBoundToCallee,
  prefixOperand,
  TYPED_CALLEE_PREFIX_TYPES,
  unwrapValue,
} from "@aburi/core"
import { childBelow, childrenBelow, parentOf, Unread } from "@aburi/tree-sitter-support"
import type { Node, Tree } from "web-tree-sitter"

/**
 * A tagged template with type arguments, `` tag<T>`…` ``, which TypeScript reads as a call of
 * `tag`. The grammar has no such form and spreads it over whatever its tokens parse as: an
 * instantiation completed with a `!` the source does not hold, comparisons, a shift, a union or a
 * sequence, or, at the end of a concise arrow's body, the arrow called with the template.
 */
export interface TypedTag {
  /** The expression the type arguments follow. */
  readonly tag: Node
  /** The `<` the type arguments open with. */
  readonly opening: Node
  readonly template: Node
  /**
   * Whether TypeScript awaits the call itself, not a member, subscript, call or `!` written on its
   * result: the grammar binds an `await` written before the tag to the tag alone.
   */
  readonly awaited: boolean
  /** The concise arrow the grammar ended before the template, whose body TypeScript runs it in. */
  readonly arrow: Node | null
}

/** Marks a tree parsed from a JavaScript file, where `a < b > `…`` is the comparisons it reads as. */
export function rememberJavaScript(tree: Tree): void {
  JAVASCRIPT_TREES.add(tree)
  READINGS.delete(tree)
}

const JAVASCRIPT_TREES = new WeakSet<Tree>()

export function isJavaScript(tree: Tree): boolean {
  return JAVASCRIPT_TREES.has(tree)
}

/**
 * Whether `node` lies in the type arguments of a typed tag the grammar read as operators, where the
 * angles are the list's and the grouping it gives what is written between them is not the program's.
 */
export function inSplitTypeArguments(node: Node): boolean {
  const spans = readingsOf(node.tree).splitSpans
  let low = 0
  let high = spans.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const [from, to] = spans[middle] ?? [0, 0]
    if (node.startIndex < from) high = middle - 1
    else if (node.endIndex > to) low = middle + 1
    else return true
  }
  return false
}

type Span = readonly [from: number, to: number]

/**
 * The typed tags of a tree and the typed calls the grammar bound an operator to, found once per
 * tree: a callee is read down a chain, and each parent a reading asks the tree for costs the chain's
 * depth.
 */
interface Readings {
  readonly byTemplate: ReadonlyMap<number, TypedTag>
  /** By a typed tag's template's id, the chain written on the tag's result. */
  readonly chains: ReadonlyMap<number, Chain>
  /** By the id of a call the grammar made of a typed tag's template, the typed tag. */
  readonly byCall: ReadonlyMap<number, TypedTag>
  readonly splitSpans: readonly Span[]
  /** By the id of each node of a chain the grammar built around a concise arrow, that arrow. */
  readonly arrowOnChain: ReadonlyMap<number, Node>
  /** By a concise arrow's id, the chain its body runs to the end of. */
  readonly chainOfArrow: ReadonlyMap<number, Chain>
  /**
   * The ids of the ends of the chains written on typed tags and typed calls the grammar bound an
   * `await` to: the last link or `!` of each, or the tag's or call's result where nothing is written
   * on it.
   */
  readonly awaitedChainTops: ReadonlySet<number>
  /**
   * By the id of a node that ends a chain written on a typed tag or a typed call, the expression
   * written before the tag or callee that the grammar bound into it, which TypeScript applies to the
   * whole chain.
   */
  readonly boundBefore: ReadonlyMap<number, Node>
  /**
   * By the id of the last link and of the end of each chain written on a typed call the grammar bound
   * a prefix to, that chain and how TypeScript reads the operators written before it.
   */
  readonly prefixedChains: ReadonlyMap<number, PrefixedChain>
  /**
   * By the id of each link of a chain written on a typed call the grammar bound a prefix to, the
   * callee that chain starts from, read past the prefix, and of one written on an asserted `new`,
   * that `new`.
   */
  readonly chainHeads: ReadonlyMap<number, Node>
  /** By the id of a node the grammar split a typed tag's type arguments into, what it reads as. */
  readonly readingOfSplit: ReadonlyMap<number, Node>
  /** By the id of what a split reads as, the outermost split that reads as it. */
  readonly splitOfReading: ReadonlyMap<number, Node>
  readonly asserted: AssertedChains
  /** The ids of the last link of each asserted chain and of the end `!`s give it. */
  readonly assertedChainTops: ReadonlySet<number>
}

/**
 * The chains written on a `new` that a `<T>` precedes. TypeScript asserts the whole chain, and the
 * grammar the `new` alone, reading `<T>new A(x).m()` as `(<T>new A(x)).m()`.
 */
export interface AssertedChains {
  /** By the id of the node that ends such a chain, the outermost assertion written before it. */
  readonly byEnd: ReadonlyMap<number, Node>
  /** By the id of such an assertion, what it is written before: the `new`, or another assertion. */
  readonly operands: ReadonlyMap<number, Node>
}

export function assertedChainsOf(tree: Tree): AssertedChains {
  return readingsOf(tree).asserted
}

/** Whether TypeScript reads a `<T>` around `node`, the end of an asserted chain or its last link. */
export function endsAssertedChain(node: Node): boolean {
  return readingsOf(node.tree).assertedChainTops.has(node.id)
}

const READINGS = new WeakMap<Tree, Readings>()

function readingsOf(tree: Tree): Readings {
  const cached = READINGS.get(tree)
  if (cached !== undefined) return cached
  const byTemplate = new Map<number, TypedTag>()
  const chains = new Map<number, Chain>()
  const byCall = new Map<number, TypedTag>()
  const splitSpans: Span[] = []
  const arrowOnChain = new Map<number, Node>()
  const chainOfArrow = new Map<number, Chain>()
  const awaitedChainTops = new Set<number>()
  const boundBefore = new Map<number, Node>()
  const readingOfSplit = new Map<number, Node>()
  const splitOfReading = new Map<number, Node>()
  const prefixedChains = new Map<number, PrefixedChain>()
  const chainHeads = new Map<number, Node>()
  const assertions: Node[] = []
  const tags = new Set<number>()
  const candidates = ["template_string", "type_assertion", ...TYPED_CALLEE_PREFIX_TYPES]
  for (const node of tree.rootNode.descendantsOfType(candidates)) {
    if (node?.type === "type_assertion") {
      assertions.push(node)
      continue
    }
    const prefixed = node === null ? null : prefixedChainOf(node)
    if (prefixed !== null) {
      const { chain, prefix, call, awaitsChain } = prefixed
      boundBefore.set(chain.end.id, prefix)
      if (awaitsChain) awaitedChainTops.add(chain.end.id)
      prefixedChains.set(chain.lastLink.id, prefixed)
      prefixedChains.set(chain.end.id, prefixed)
      const head = calledNode(call)
      for (let link: Node | null = call; link !== null && head !== null; link = link.parent) {
        chainHeads.set(link.id, head)
        if (link.equals(chain.end)) break
      }
      continue
    }
    const template = node?.type === "template_string" ? node : null
    const reading = template === null ? null : readTypedTag(template)
    if (template === null || reading === null) continue
    const { typed, chain } = reading
    for (const { split, reading } of chain.splits) {
      readingOfSplit.set(split.id, reading)
      splitOfReading.set(reading.id, split)
    }
    tags.add(typed.tag.id)
    if (tagAwait(typed) !== null) awaitedChainTops.add(chain.end.id)
    const around = boundBeforeTag(typed)
    if (around !== null) boundBefore.set(chain.end.id, around)
    byTemplate.set(template.id, typed)
    chains.set(template.id, chain)
    const call = template.parent
    if (call !== null && calleeCalledWith(call, template) !== null) byCall.set(call.id, typed)
    if (typed.opening.parent?.type !== "type_arguments") {
      splitSpans.push([typed.opening.startIndex, typed.template.startIndex])
    }
    if (typed.arrow === null) continue
    chainOfArrow.set(typed.arrow.id, chain)
    for (let node = template.parent; node !== null; node = node.parent) {
      arrowOnChain.set(node.id, typed.arrow)
      if (node.id === chain.end.id) break
    }
  }
  const byEnd = new Map<number, Node>()
  const operands = new Map<number, Node>()
  const assertedChainTops = new Set<number>()
  const constructions = assertions.flatMap((assertion) => {
    const written = assertedConstruction(assertion)
    return written === null ? [] : [{ assertion, written }]
  })
  if (constructions.length > 0) learnParents(tree.rootNode)
  for (const { assertion, written } of constructions) {
    if (parentOf(assertion)?.type === "type_assertion") continue
    const chain = chainFrom(assertion, assertion.startIndex)
    // The rest of a typed tag's or an instantiation's chain is written past type arguments.
    if (chain.end.equals(assertion) || tags.has(chain.end.id)) continue
    if (parentOf(chain.end)?.type === "instantiation_expression") continue
    byEnd.set(chain.end.id, assertion)
    assertedChainTops.add(chain.end.id).add(chain.lastLink.id)
    for (const { outer, operand } of written.assertions) operands.set(outer.id, operand)
    for (let link = parentOf(assertion); link !== null; link = parentOf(link)) {
      chainHeads.set(link.id, written.construction)
      if (link.equals(chain.end)) break
    }
  }
  const readings = {
    byTemplate,
    chains,
    byCall,
    splitSpans,
    arrowOnChain,
    chainOfArrow,
    awaitedChainTops,
    boundBefore,
    readingOfSplit,
    splitOfReading,
    prefixedChains,
    chainHeads,
    asserted: { byEnd, operands },
    assertedChainTops,
  }
  READINGS.set(tree, readings)
  return readings
}

// Chains nested in one another's arguments each climb from where they start, so `parentOf` is given
// every parent on one walk down rather than asked to find each from the root.
function learnParents(root: Node): void {
  const unread = new Unread([root])
  for (const node of unread) unread.add(childrenBelow(node))
}

// The `new` an assertion is written before, and each assertion on the way to it with its operand.
function assertedConstruction(assertion: Node): {
  readonly construction: Node
  readonly assertions: readonly { readonly outer: Node; readonly operand: Node }[]
} | null {
  const assertions: { outer: Node; operand: Node }[] = []
  let construction = assertion
  while (construction.type === "type_assertion") {
    const operand = assertedOperand(construction)
    if (operand === null) return null
    assertions.push({ outer: construction, operand })
    construction = operand
  }
  return construction.type === "new_expression" ? { construction, assertions } : null
}

function assertedOperand(assertion: Node): Node | null {
  const [types, operand, ...parked] = assertion.namedChildren.filter(
    (child) => child !== null && child.type !== "comment",
  )
  return types?.type === "type_arguments" && parked.length === 0 ? (operand ?? null) : null
}

export function typedTagOf(template: Node): TypedTag | null {
  return readingsOf(template.tree).byTemplate.get(template.id) ?? null
}

/** The typed tag a call stands in for, where the grammar read its template as the call's argument. */
export function typedTagCalledBy(call: Node): TypedTag | null {
  return readingsOf(call.tree).byCall.get(call.id) ?? null
}

/**
 * Whether TypeScript awaits `node`, the end of the chain written on a typed tag's or typed call's
 * result or that result itself, where the grammar bound the `await` written before the tag or the
 * callee to it alone.
 */
export function isAwaitedTypedChain(node: Node): boolean {
  return readingsOf(node.tree).awaitedChainTops.has(node.id)
}

/**
 * The `await` or operator written before a typed tag that the grammar bound into the instantiation
 * it completed with a `!`, or before a typed call that the grammar bound to the callee, where `node`
 * ends the chain on the tag's or call's result: TypeScript applies it to the whole chain, so `node`
 * spans it.
 */
export function boundBeforeTypedChain(node: Node): Node | null {
  return readingsOf(node.tree).boundBefore.get(node.id) ?? null
}

/**
 * Whether TypeScript reads `node`, the end of a chain on a typed tag or a typed call, inside what
 * precedes the tag or the callee.
 */
export function endsTypedChainInside(node: Node): boolean {
  const readings = readingsOf(node.tree)
  return readings.awaitedChainTops.has(node.id) || readings.boundBefore.has(node.id)
}

/**
 * What TypeScript reads `node` as, where `node` is part of the grouping the grammar split a typed
 * tag's type arguments into: the chain on the tag's result as far as `node` holds it, or the `as` or
 * `satisfies` the grammar bound inside it.
 */
export function typedTagSplitReading(node: Node): Node | null {
  return readingsOf(node.tree).readingOfSplit.get(node.id) ?? null
}

/** The outermost node of the grouping split from a typed tag's type arguments that reads as `node`. */
export function typedTagSplitAround(node: Node): Node | null {
  return readingsOf(node.tree).splitOfReading.get(node.id) ?? null
}

function readTypedTag(template: Node): { typed: TypedTag; chain: Chain } | null {
  if (isJavaScript(template.tree)) return null
  const opening = typeArgumentsOpening(template)
  const tag = opening === null ? null : tagBefore(opening)
  if (opening === null || tag === null) return null
  const call = template.parent
  const callee = call === null ? null : calleeCalledWith(call, template)
  const arrow = callee?.type === "arrow_function" ? callee : null
  const typed = { tag, opening, template, awaited: false, arrow }
  const chain = chainOf(typed)
  const awaitsCall = callee !== null && arrow === null && call?.parent?.type === "await_expression"
  // An `await` the grammar bound to the tag waits on the chain written on the tag's result, if any.
  const awaitsTag = tagAwait(typed) !== null && chain.end.equals(typedTagResult(typed))
  return { typed: { ...typed, awaited: awaitsTag || awaitsCall }, chain }
}

function chainFor(typed: TypedTag): Chain {
  return readingsOf(typed.template.tree).chains.get(typed.template.id) ?? chainOf(typed)
}

/**
 * The node that stands for the typed tag's result: the call the grammar made of its template, or
 * the template.
 */
export function typedTagResult({ template }: TypedTag): Node {
  const call = template.parent
  return call !== null && calleeCalledWith(call, template) !== null ? call : template
}

/**
 * The chain TypeScript reads written on a typed tag's or a typed call's result: its members,
 * subscripts and calls and the `!`s between and after them, seen through the grouping the grammar
 * split a tag's type arguments into, which only ever holds the chain as far as it has gone.
 */
interface Chain {
  /** The last member, subscript or call, or the result where none is written on it. */
  readonly lastLink: Node
  /** The last `!` written after `lastLink`, or `lastLink`. */
  readonly end: Node
  readonly splits: readonly Split[]
}

interface Split {
  readonly split: Node
  readonly reading: Node
}

function chainOf(typed: TypedTag): Chain {
  return chainFrom(typedTagResult(typed), (tagAwait(typed) ?? typed.tag).startIndex)
}

// `start` is where what TypeScript reads as the chain's head begins: a grouping the grammar split
// out of type arguments only reads as part of the chain where it starts there or later.
function chainFrom(result: Node, start: number): Chain {
  const splits: Split[] = []
  let lastLink = result
  let end = lastLink
  // A `,` binds looser than `as` and `satisfies`, so the grammar puts one written after the template
  // inside the sequence it split `<A, B>` into, where it asserts the call and ends the chain.
  let assertion: Node | null = null
  for (
    let node = end, parent = parentOf(node);
    parent !== null;
    node = parent, parent = parentOf(node)
  ) {
    if (
      assertion === null &&
      ASSERTIONS.has(parent.type) &&
      firstWrittenChild(parent)?.equals(node)
    ) {
      assertion = parent
    } else if (chainedFrom(parent)?.equals(node) !== true) {
      break
    } else if (SPLITTING_TYPES.has(parent.type)) {
      if (parent.startIndex < start) break
      splits.push({ split: parent, reading: assertion ?? end })
    } else if (assertion !== null) {
      break
    } else {
      end = parent
      if (parent.type !== "non_null_expression") lastLink = parent
    }
  }
  return { lastLink, end, splits }
}

const ASSERTIONS: ReadonlySet<string> = new Set(["as_expression", "satisfies_expression"])

/**
 * The node standing for the call TypeScript reads `value` as: a call, the template of a typed tag
 * the grammar spread over operators, or the call of a chain written on one. A chain on a typed call
 * the grammar bound an operator to is that operator's operand to TypeScript, and no call, and so is
 * one on a `new` it bound a `<T>` to.
 */
export function callOf(value: Node): Node | null {
  return endsAssertedChain(value) ? null : callEndingAt(value)
}

/** The call `value` holds, as `callOf` reads it, past every assertion written around it. */
export function callPastAssertions(value: Node): Node | null {
  return callEndingAt(valuePastAssertions(value))
}

/** What `value` holds past the parentheses and the assertions around it, `<T>x` as `x as T`. */
export function valuePastAssertions(value: Node): Node {
  let held = unwrapValue(value)
  while (held.type === "type_assertion") {
    const operand = assertedOperand(held)
    if (operand === null) break
    held = unwrapValue(operand)
  }
  return held
}

function callEndingAt(value: Node): Node | null {
  if (arrowReadingOf(value) !== null) return null
  const readings = readingsOf(value.tree)
  if (readings.prefixedChains.has(value.id)) return null
  const typed = typedTagBelow(value)
  if (typed === null) return value.type === "call_expression" ? value : null
  return spans(value, typed) && tagAwait(typed) === null ? lastCall(typed) : null
}

/**
 * The call an `await` waits on, as `callOf` reads it, where `value` is the `await` or the end of a
 * chain on a typed tag or a typed call the grammar bound that `await` to, written alone before it.
 */
export function awaitedCallOf(value: Node): Node | null {
  if (value.type === "await_expression") {
    const operand = firstWrittenChild(value)
    return operand === null ? null : callPastAssertions(operand)
  }
  const prefixed = readingsOf(value.tree).prefixedChains.get(value.id)
  if (prefixed !== undefined) {
    const { lastLink } = prefixed.chain
    return prefixed.awaitedAlone && lastLink.type === "call_expression" ? lastLink : null
  }
  const typed = typedTagBelow(value)
  return typed !== null && spans(value, typed) && tagAwait(typed) !== null ? lastCall(typed) : null
}

function lastCall(typed: TypedTag): Node | null {
  const { lastLink } = chainFor(typed)
  return lastLink.type === "call_expression" || lastLink.type === "template_string"
    ? lastLink
    : null
}

// The expression inside the instantiation the grammar completed with a `!`, other than the tag.
function boundBeforeTag(typed: TypedTag): Node | null {
  const call = typed.template.parent
  const callee = call === null ? null : calleeCalledWith(call, typed.template)
  if (callee?.type !== "non_null_expression" || callee.lastChild?.isMissing !== true) return null
  const written = firstWrittenChild(callee)
  if (written?.type !== "instantiation_expression") return written
  const expression = firstWrittenChild(written)
  return expression === null || expression.equals(typed.tag) ? null : expression
}

// The grammar binds an `await` written before the tag to the tag alone.
function tagAwait({ tag }: TypedTag): Node | null {
  const awaiting = tag.parent
  return awaiting?.type === "await_expression" && awaiting.endIndex === tag.endIndex
    ? awaiting
    : null
}

// Where the grammar bound an operator into the tag (`a + sql<T>\`…\``), no node is the call.
function spans(node: Node, typed: TypedTag): boolean {
  const start = tagAwait(typed) ?? typed.tag
  return node.startIndex === start.startIndex && node.endIndex === chainFor(typed).lastLink.endIndex
}

function typedTagBelow(node: Node): TypedTag | null {
  for (let at: Node | null = node; at !== null; at = chainedFrom(at)) {
    if (at.type === "template_string") return typedTagOf(at)
    const typed = typedTagCalledBy(at)
    if (typed !== null) return typed
  }
  return null
}

// The node a chain on a typed tag's or typed call's result goes on from to `node`: the object of a
// member or a subscript, the callee of a call, what a written `!` asserts, or the right operand the
// grammar read the template into when it split the type arguments, through a union or a sequence.
function chainedFrom(node: Node): Node | null {
  if (SPLITTING_TYPES.has(node.type)) return lastWrittenChild(node)
  if (node.type === "non_null_expression") {
    return node.lastChild?.isMissing === true ? null : firstWrittenChild(node)
  }
  const field = CHAIN_FIELDS.get(node.type)
  return field === undefined ? null : node.childForFieldName(field)
}

/** The concise arrow `node` is, where the grammar ended its body before a typed tag's template. */
export function arrowReadingOf(node: Node): Node | null {
  const readings = readingsOf(node.tree)
  const arrow = readings.arrowOnChain.get(node.id)
  const chain = arrow === undefined ? undefined : readings.chainOfArrow.get(arrow.id)
  // The `!`s that end the body are the arrow's, so the arrow is also what they assert.
  return chain !== undefined && (chain.end.equals(node) || chain.lastLink.equals(node))
    ? (arrow ?? null)
    : null
}

/** The node that spans an arrow's body, through a typed tag's template the grammar left outside. */
export function arrowBodyTop(arrow: Node): Node | null {
  return readingsOf(arrow.tree).chainOfArrow.get(arrow.id)?.end ?? null
}

/**
 * The concise arrow whose body TypeScript reads `child` as part of, where `node` is on the chain the
 * grammar built around that arrow and `child` is not the arrow itself.
 */
export function arrowAround(node: Node, child: Node): Node | null {
  const arrow = readingsOf(node.tree).arrowOnChain.get(node.id)
  return arrow === undefined || arrow.id === child.id ? null : arrow
}

/** The chain on a typed call's result that the grammar bound an `await` or a prefix operator to. */
interface PrefixedChain {
  readonly chain: Chain
  /** The typed call the chain starts with. */
  readonly call: Node
  /** The outermost operator written before the callee. */
  readonly prefix: Node
  /** Whether the operator nearest the callee is an `await`, which waits on the whole chain. */
  readonly awaitsChain: boolean
  /** Whether that `await` is the only operator, so the value TypeScript reads is the awaited chain. */
  readonly awaitedAlone: boolean
}

function prefixedChainOf(prefix: Node): PrefixedChain | null {
  const call = parentOf(prefix)
  const bound = call === null ? null : prefixBoundToCallee(call)
  if (call === null || bound === null || !bound.equals(prefix)) return null
  let nearest = prefix
  for (let operand = prefixOperand(prefix); operand !== null; operand = prefixOperand(operand)) {
    if (prefixOperand(operand) === null) break
    nearest = operand
  }
  const awaitsChain = nearest.type === "await_expression"
  return {
    chain: chainFrom(call, prefix.startIndex),
    call,
    prefix,
    awaitsChain,
    awaitedAlone: awaitsChain && nearest.equals(prefix),
  }
}

/**
 * Whether `prefix`, an operator the grammar bound to a typed call's callee, is the only one written
 * before that callee.
 */
export function boundAlone(prefix: Node): boolean {
  const operand = prefixOperand(prefix)
  return operand !== null && prefixOperand(operand) === null
}

/**
 * Where the expression TypeScript reads `link` as begins, where `link` is a call, member or
 * subscript of a chain the grammar bound what is written before it to the head of: the callee or
 * the `new` the chain starts from.
 */
export function prefixedChainHead(link: Node): Node | null {
  return readingsOf(link.tree).chainHeads.get(link.id) ?? null
}

/**
 * What `call` calls: the `function` field read past any operator the grammar bound to a typed
 * callee. A call the grammar recovered without that field is read from its first named child, where
 * its callee is written.
 */
export function writtenCallee(call: Node): Node | null {
  return childBelow(call, "function") === null ? call.namedChild(0) : calledNode(call)
}

/** The call that calls `callee`, read past any `await` or prefix operator bound between them. */
export function callOfCallee(callee: Node): Node | null {
  let below = callee
  let at = parentOf(callee)
  while (at !== null && prefixOperand(at)?.equals(below) === true) {
    below = at
    at = parentOf(at)
  }
  return at?.type === "call_expression" && writtenCallee(at)?.equals(callee) === true ? at : null
}

const CHAIN_FIELDS: ReadonlyMap<string, string> = new Map([
  ["member_expression", "object"],
  ["subscript_expression", "object"],
  ["call_expression", "function"],
])

function calleeCalledWith(call: Node, template: Node | null): Node | null {
  if (call.type !== "call_expression" || template === null) return null
  if (call.childForFieldName("arguments")?.equals(template) !== true) return null
  return call.childForFieldName("function")
}

// The grammar reads `tag < A | B > \`…\`` and `tag < A, B > \`…\`` around a union and a sequence.
const SPLITTING_TYPES: ReadonlySet<string> = new Set(["binary_expression", "sequence_expression"])

function lastWrittenChild(node: Node): Node | null {
  for (let i = node.namedChildCount - 1; i >= 0; i--) {
    const child = node.namedChild(i)
    if (child !== null && child.type !== "comment") return child
  }
  return null
}

function firstWrittenChild(node: Node): Node | null {
  return node.namedChildren.find((child) => child !== null && child.type !== "comment") ?? null
}

const CLOSING_ANGLES: ReadonlyMap<string, number> = new Map([
  [">", 1],
  [">>", 2],
  [">>>", 3],
])

const BRACKETS: ReadonlyMap<string, string> = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
])

const CLOSING_BRACKETS: ReadonlySet<string> = new Set(BRACKETS.values())

function typeArgumentsOpening(template: Node): Node | null {
  return instantiationOpening(template) ?? balancedOpening(template)
}

// Where the grammar read the type arguments as types, in an instantiation it completed with a `!`
// or ended a concise arrow's body with, their list is its own.
function instantiationOpening(template: Node): Node | null {
  const call = parentOf(template)
  const callee = call === null ? null : calleeCalledWith(call, template)
  const instantiation =
    callee?.type === "arrow_function"
      ? callee.childForFieldName("body")
      : callee?.type === "non_null_expression" && callee.lastChild?.isMissing === true
        ? firstWrittenChild(callee)
        : null
  if (instantiation?.type !== "instantiation_expression") return null
  return instantiation.childForFieldName("type_arguments")?.firstChild ?? null
}

// Read backwards from the template, the `<` the closing angles before it balance, as TypeScript
// matches type arguments: over tokens a type is written with, brackets balanced.
function balancedOpening(template: Node): Node | null {
  let after = tokenBefore(template)
  let angles = after === null ? 0 : (CLOSING_ANGLES.get(after.type) ?? 0)
  if (after === null || angles === 0) return null
  const brackets: string[] = []
  for (let token = tokenBefore(after); token !== null; after = token, token = tokenBefore(token)) {
    if (after.type === "(" && ENDS_AN_OPERAND.has(token.type)) return null
    const closing = CLOSING_ANGLES.get(token.type)
    if (closing !== undefined) angles += closing
    else if (token.type === "<") {
      angles -= 1
      if (angles === 0) return brackets.length === 0 ? token : null
    } else if (CLOSING_BRACKETS.has(token.type)) brackets.push(token.type)
    else if (BRACKETS.has(token.type)) {
      if (brackets.pop() !== BRACKETS.get(token.type)) return null
    } else if (!writtenInAType(token, after, brackets.length > 0)) return null
  }
  return null
}

// A call's parentheses follow an operand; a type's follow an operator, a `<` or a `,`.
const ENDS_AN_OPERAND: ReadonlySet<string> = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  "predefined_type",
  "this",
  "true",
  "false",
  "null",
  "undefined",
  "number",
  "string",
  "template_string",
  ")",
  "]",
])

const TYPE_WORDS: ReadonlySet<string> = new Set([
  "identifier",
  "type_identifier",
  "property_identifier",
  "shorthand_property_identifier",
  "predefined_type",
  "this",
  "true",
  "false",
  "null",
  "undefined",
  "string",
  "template_string",
  "template_literal_type",
  "number",
  ".",
  ",",
  "|",
  "&",
  "=>",
  "...",
  "typeof",
  "keyof",
  "readonly",
  "unique",
  "infer",
  "extends",
  "is",
  "asserts",
  "new",
  "abstract",
  "void",
  "in",
  "as",
])

// Written only inside an object type, a tuple or a parameter list.
const NESTED_TYPE_WORDS: ReadonlySet<string> = new Set([":", ";", "?"])

function writtenInAType(token: Node, after: Node, nested: boolean): boolean {
  if (TYPE_WORDS.has(token.type)) return true
  if (NESTED_TYPE_WORDS.has(token.type)) return nested
  return token.type === "-" && after.type === "number"
}

// A tag is a left-hand-side expression: an operator before it binds the call to its right.
const TAG_TYPES: ReadonlySet<string> = new Set([
  "identifier",
  "this",
  "super",
  "member_expression",
  "subscript_expression",
  "call_expression",
  "parenthesized_expression",
  "non_null_expression",
])

// Tokens that end a tag without being one, read up to the expression they end.
const TAG_ENDINGS: ReadonlySet<string> = new Set([
  "property_identifier",
  "private_property_identifier",
  "arguments",
])

function tagBefore(opening: Node): Node | null {
  const last = tokenBefore(opening)
  if (last === null) return null
  let tag = TAG_TYPES.has(last.type) ? last : null
  for (
    let node = last.parent;
    node !== null && node.endIndex === last.endIndex;
    node = node.parent
  ) {
    if (TAG_TYPES.has(node.type)) tag = node
    else if (!TAG_ENDINGS.has(node.type)) break
  }
  return tag
}

// Strings, numbers and comments are tokens to this reading, whatever the grammar holds inside them.
const ATOMS: ReadonlySet<string> = new Set([
  "string",
  "template_string",
  "template_literal_type",
  "number",
  "regex",
  "predefined_type",
  "comment",
])

// The written token before `node`, past comments and the tokens the grammar inserted.
function tokenBefore(node: Node): Node | null {
  for (let token = previousToken(node); token !== null; token = previousToken(token)) {
    if (token.type !== "comment" && token.endIndex > token.startIndex) return token
  }
  return null
}

function previousToken(node: Node): Node | null {
  for (let at: Node | null = node; at !== null; at = at.parent) {
    const previous = at.previousSibling
    if (previous !== null) return lastToken(previous)
  }
  return null
}

function lastToken(node: Node): Node {
  let token = node
  while (!ATOMS.has(token.type) && token.childCount > 0) {
    const last = token.child(token.childCount - 1)
    if (last === null) break
    token = last
  }
  return token
}
