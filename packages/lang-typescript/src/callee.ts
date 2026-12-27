import {
  type Descent,
  descend,
  readStaticString,
  readTemplatePieces,
  receiverHead,
  resultOf,
  unwrapValue,
} from "@aburi/core"
import { childBelow, oncePerNode, parentOf, walkedOnce } from "@aburi/tree-sitter-support"
import {
  type CallArguments,
  type CallCandidate,
  type CalleeReading,
  type CallSiteRef,
  COMPUTED_TARGET_SEGMENT,
  type Construction,
  type MemberOutline,
  type ObjectCall,
  type ObjectOutline,
  type OpenObject,
  type OutlinedArguments,
  type PackageReference,
  type PassedReference,
  type TextCall,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { findChild, firstNonCommentChild, throughParentheses } from "./ast-helpers"
import { chosenFrom } from "./choices"
import { readMemberPath, readMembers, subscriptKey, subscriptSegment } from "./member-path"
import { requireSpecifier } from "./module-loads"
import { bindingOf, isModuleDeclaration } from "./name-binding"
import { functionAbove, outermostParameterOf } from "./parameter-read"
import {
  awaitedCallGiving,
  calleeTypeOf,
  constantNamedBy,
  constructedName,
  initializingCall,
  isMemberRead,
  isReadOffImport,
  receiverOf,
  receiverValueOf,
  rootOf,
  thisBindingAt,
  typingCallOf,
  valueTypeOf,
} from "./receiver-type"
import {
  callOfCallee,
  endsTypedChainInside,
  isAwaitedTypedChain,
  prefixedChainHead,
  type TypedTag,
  typedTagCalledBy,
  typedTagOf,
  typedTagResult,
  typedTagSplitAround,
  typedTagSplitReading,
  writtenCallee,
} from "./typed-tag"

/**
 * Where a walk records a call: a call, a `new`, and the template of a tagged template with type
 * arguments, which stands for a call the grammar spread over other nodes.
 */
export function isCallSite(node: Node): boolean {
  switch (node.type) {
    case "call_expression":
      return typedTagCalledBy(node) === null
    case "new_expression":
      return true
    case "template_string":
      return typedTagOf(node) !== null
    default:
      return false
  }
}

/** Where a walk records a call of a function, as `isCallSite` reads one. */
export function isFunctionCallSite(node: Node): boolean {
  return node.type !== "new_expression" && isCallSite(node)
}

interface CallParts {
  readonly callee: Node
  readonly argsNode: Node | null
  readonly inAwait: boolean
  readonly inNew: boolean
  /** Where the call TypeScript reads begins. */
  readonly start: Node
  /** What a chain written on the call's result is read from. */
  readonly result: Node
}

function callParts(node: Node): CallParts | null {
  switch (node.type) {
    case "template_string": {
      const typed = typedTagOf(node)
      return typed === null ? null : typedTagParts(typed)
    }
    case "call_expression": {
      const typed = typedTagCalledBy(node)
      if (typed !== null) return typedTagParts(typed)
      // An operator the grammar bound to the callee a chain starts from is written before the chain.
      return writtenParts(node, writtenCallee(node), prefixedChainHead(node) ?? node)
    }
    case "new_expression":
      return writtenParts(node, node.childForFieldName("constructor") ?? node.namedChild(0), node)
    default:
      return null
  }
}

// What a call is made on, as `callParts` reads it, without the parent its `inAwait` asks the tree
// for: a callee is read down a chain, where each parent costs the chain's depth.
function calledFunction(call: Node): Node | null {
  return typedTagCalledBy(call)?.tag ?? writtenCallee(call)
}

function typedTagParts(typed: TypedTag): CallParts {
  const { tag, template, awaited } = typed
  return {
    callee: tag,
    argsNode: template,
    inAwait: awaited || isAwaitedTogether(typedTagResult(typed)),
    inNew: false,
    start: tag,
    result: typedTagResult(typed),
  }
}

function writtenParts(node: Node, callee: Node | null, start: Node): CallParts | null {
  if (callee === null) return null
  return {
    callee,
    argsNode: node.childForFieldName("arguments") ?? findChild(node, "arguments"),
    inAwait:
      parentOf(node)?.type === "await_expression" ||
      isAwaitedTypedChain(node) ||
      isAwaitedTogether(node),
    inNew: node.type === "new_expression",
    start,
    result: node,
  }
}

export function readCall(node: Node): CallCandidate | null {
  const parts = isCallSite(node) ? callParts(node) : null
  if (parts === null) return null
  const { callee, argsNode } = parts
  const called = calledAt(callee)
  const reading = calleeReadingOf(called, node)
  if (reading === null) return null
  const args = writtenArguments(argsNode).map(unwrapValue)
  return {
    ...reading,
    line: parts.start.startPosition.row + 1,
    argumentCount: args.length,
    inAwait: parts.inAwait,
    inNew: parts.inNew,
    ...(functionAbove(node) === null ? {} : { inFunction: true }),
    literalArgs: args.map(literalOf),
    ...argumentReadings(args),
    ...chainOf(parts.result),
    ...chainedArgsOf(callee, parts.result),
    ...(parts.inNew ? {} : choicesFor(callee, node)),
  }
}

/** What a call is made on: a callee as it is written, or as a side of a choice in it would have it. */
interface Called {
  /** The callee's text, or the side's. */
  readonly written: Node
  /** The members read off `written` to what is called. */
  readonly members: readonly string[]
  /** What is called; null where that is a member of a side, which no node of the tree is. */
  readonly itself: Node | null
  /** What it is a member of; null where it is none, and where that is itself a member of a side. */
  readonly receiver: Node | null
  /** What the receiver is or is read off. */
  readonly base: Node | null
}

function calledAt(callee: Node): Called {
  // `this.save!()` asserts the member is there, which says nothing of the receiver.
  const itself = receiverValueOf(callee) ?? callee
  const receiver = receiverOf(itself)
  return { written: callee, members: [], itself, receiver, base: receiver }
}

function calledOn(side: Node, members: readonly string[]): Called {
  if (members.length === 0) return calledAt(side)
  const base = receiverValueOf(side) ?? side
  const receiver = members.length === 1 ? base : null
  return { written: side, members, itself: null, receiver, base }
}

function shapeOf({ written, members }: Called): CalleeShape | null {
  const shape = describeCallee(written)
  if (shape === null || members.length === 0) return shape
  const { target, dynamic, opaque, computed } = shape
  return {
    target: [target, ...members].join("."),
    dynamic: dynamic || opaque,
    opaque: false,
    ...(computed === undefined ? {} : { computed }),
  }
}

function calleeReadingOf(called: Called, site: Node): CalleeReading | null {
  const shape = shapeOf(called)
  if (shape === null) return null
  return {
    target: shape.target,
    ...computedKeysOf(shape),
    ...(shape.dynamic ? { dynamicReceiver: true } : {}),
    ...receiverReadings(called, shape.target, site),
    ...rootReadings(called),
    ...calleeValueReadings(called),
    ...headBindingFlags(called.written),
  }
}

/** The call as it is on each side of the choice its callee is, or is read off: `(trx ?? db)("a")`. */
function choicesFor(callee: Node, site: Node): Pick<CallCandidate, "choices"> {
  const choices = sidesCalled(callee).flatMap((called) => calleeReadingOf(called, site) ?? [])
  return choices.length === 0 ? {} : { choices }
}

function sidesCalled(callee: Node): Called[] {
  const { head, members } = readMembers(callee)
  return chosenFrom(head).map((side) => calledOn(side, members))
}

type ReceiverReadings = Pick<
  CallCandidate,
  "receiverType" | "importedReceiver" | "receiverCall" | "receiverAwaitedCall" | "thisBinding"
>

function receiverReadings(called: Called, target: string, site: Node): ReceiverReadings {
  const receiverType = receiverTypeOf(called)
  const made = receiverType === null ? receiverMakerOf(called) : {}
  const thisBinding = THIS_RECEIVERS.has(receiverHead(target) ?? "") ? thisBindingAt(site) : null
  return {
    ...(receiverType === null ? {} : { receiverType }),
    ...(called.base !== null && isReadOffImport(called.base) ? { importedReceiver: true } : {}),
    ...made,
    ...(thisBinding === null ? {} : { thisBinding }),
  }
}

function receiverTypeOf({ itself, receiver }: Called): string | null {
  if (itself?.type === "super") return valueTypeOf(itself)
  return receiver === null ? null : valueTypeOf(receiver)
}

const THIS_RECEIVERS: ReadonlySet<string> = new Set(["this", "super"])

/**
 * The name or member path `value` is, as a call through it would be read. Null for any other value,
 * and for one whose head holds no function another module or another Symbol declares.
 */
export function readReference(value: Node): PassedReference | null {
  if (!isReference(value)) return null
  const shape = describeCallee(value)
  if (shape === null) return null
  const { receiverAwaitedCall: _promised, ...readings } = receiverReadings(
    calledAt(value),
    shape.target,
    value,
  )
  const { unboundHead, localHead } = headBindingFlags(value)
  const typed = readings.receiverType !== undefined || readings.receiverCall !== undefined
  if (unboundHead === true || ((shape.dynamic || localHead === true) && !typed)) return null
  return {
    target: shape.target,
    line: value.startPosition.row + 1,
    ...readings,
    ...(localHead === true ? { localHead } : {}),
  }
}

export function isReference(value: Node): boolean {
  return REFERENCES.has(value.type)
}

const REFERENCES: ReadonlySet<string> = new Set([
  "identifier",
  "shorthand_property_identifier",
  "member_expression",
  "subscript_expression",
])

/** What a call hands the function it calls, and that function's name; null where none is read. */
export function handedOver(call: Node): { readonly to: string; readonly values: Node[] } | null {
  const parts = isCallSite(call) ? callParts(call) : null
  const shape = parts === null ? null : describeCallee(parts.callee)
  return parts === null || shape === null
    ? null
    : { to: shape.target, values: writtenArguments(parts.argsNode) }
}

type MakerReading = Pick<CallSiteRef, "receiverCall" | "receiverAwaitedCall">
type RootReading = Pick<
  CallSiteRef,
  "receiverRootType" | "receiverRootCall" | "receiverRootAwaitedCall"
>
type ValueReading = Pick<CallSiteRef, "calleeType" | "calleeCall" | "calleeAwaitedCall">

const AWAITS_EACH: ReadonlySet<string> = new Set(["Promise.all", "Promise.allSettled"])

/** Whether a call is an element of the array an awaited `Promise.all` is handed. */
function isAwaitedTogether(call: Node): boolean {
  const list = holderOf(call)
  const handed = list?.type === "array" ? holderOf(list) : null
  const all = handed?.type === "arguments" ? parentOf(handed) : null
  if (all?.type !== "call_expression") return false
  if (!AWAITS_EACH.has(all.childForFieldName("function")?.text ?? "")) return false
  return holderOf(all)?.type === "await_expression"
}

// The node a value is written in, past what wraps it. By parents alone, which are kept: every call
// of a chain asks, and `outermostOf` reads more of each than a long chain can bear.
function holderOf(value: Node): Node | null {
  let holder = parentOf(value)
  while (holder !== null && VALUE_WRAPPERS.has(holder.type)) holder = parentOf(holder)
  return holder
}

/** The call that gives a callee's receiver, or whose awaited result it is. */
function receiverMakerOf(
  { receiver }: Called,
  callsBack: number = CALLS_FOLLOWED_BACK,
): MakerReading {
  if (receiver === null) return {}
  const receiverCall = givingCallOf(receiver, callsBack)
  if (receiverCall !== null) return { receiverCall }
  const receiverAwaitedCall = promisingCallOf(receiver, callsBack)
  return receiverAwaitedCall === null ? {} : { receiverAwaitedCall }
}

/** The type what is called is declared with, the call that gives it, or whose awaited result it is. */
function calleeValueReadings(
  { itself }: Called,
  callsBack: number = CALLS_FOLLOWED_BACK,
): ValueReading {
  if (itself === null) return {}
  const calleeType = calleeTypeOf(itself)
  if (calleeType !== null) return { calleeType }
  const calleeCall = givingCallOf(itself, callsBack)
  if (calleeCall !== null) return { calleeCall }
  // A member read off a value is awaited nowhere, and looking costs the length of its chain.
  if (itself.type === "member_expression") return {}
  const calleeAwaitedCall = promisingCallOf(itself, callsBack)
  return calleeAwaitedCall === null ? {} : { calleeAwaitedCall }
}

/** Far enough for the client, the database and the collection a query is made on, and what makes it. */
const CALLS_FOLLOWED_BACK = 4

function givingCallOf(written: Node, callsBack: number = CALLS_FOLLOWED_BACK): CallSiteRef | null {
  const value = receiverValueOf(typedTagSplitReading(written) ?? written)
  const call = value === null ? null : callGiving(value)
  if (call === null) return null
  return makingCallOf(call, callsBack, call.id === value?.id ? "in-place" : "held")
}

/** The call a value is written as, or the one that initializes the `const` or the field it names. */
function callGiving(value: Node): Node | null {
  const isCall = value.type === "call_expression" || value.type === "template_string"
  return isCall ? value : initializingCall(value)
}

/** The call whose awaited result a value is. */
function promisingCallOf(
  written: Node,
  callsBack: number = CALLS_FOLLOWED_BACK,
): CallSiteRef | null {
  const value = unwrapValue(written)
  const awaited = awaitedCallGiving(value)
  if (awaited === null) return null
  return makingCallOf(awaited, callsBack, value.type === "identifier" ? "held" : "in-place")
}

/** What a callee's receiver is a member of: the type it is declared with, or the call that made it. */
function rootReadings(
  { base, receiver }: Called,
  callsBack: number = CALLS_FOLLOWED_BACK,
): RootReading {
  if (base === null || (receiver !== null && !isMemberRead(receiver))) return {}
  const root = rootOf(base)
  if (root === null) return {}
  const receiverRootType = valueTypeOf(root)
  if (receiverRootType !== null) return { receiverRootType }
  const isInPlace = root.type === "call_expression"
  const making = isInPlace ? root : typingCallOf(root)
  const receiverRootCall =
    making === null ? null : makingCallOf(making, callsBack, isInPlace ? "in-place" : "held")
  if (receiverRootCall !== null) return { receiverRootCall }
  const receiverRootAwaitedCall = promisingCallOf(root, callsBack)
  return receiverRootAwaitedCall === null ? {} : { receiverRootAwaitedCall }
}

/** The calls written one after another on what a call gives back. */
interface Chain {
  readonly members: readonly string[]
  /** The last of them, or the call itself where there are none. */
  readonly last: Node
}

const CHAINED = new WeakMap<Tree, Map<number, Chain>>()

function chainOf(call: Node): Pick<CallCandidate, "chainedCalls" | "chainInAwait"> {
  const { members, last } = chainedOn(call)
  if (members.length === 0) return {}
  const isAwaited = callParts(last)?.inAwait === true
  return { chainedCalls: [...members], ...(isAwaited ? { chainInAwait: true } : {}) }
}

function chainedArgsOf(callee: Node, call: Node): Pick<CallCandidate, "chainedArgs"> {
  const before = callBefore(callee)
  const calledBefore = before === null ? null : calledFunction(before)
  if (calledBefore !== null && callBefore(calledBefore) !== null) return {}
  const handed: OutlinedArguments[] = []
  for (let link = chainStep(call); link !== null; link = chainStep(link.next)) {
    handed.push(outlinedArgumentsOf(callParts(link.next)?.argsNode ?? null))
  }
  return handed.length === 0 ? {} : { chainedArgs: handed }
}

/** The call written in place whose result a callee is a member of. */
function callBefore(callee: Node): Node | null {
  const receiver = receiverOf(receiverValueOf(callee) ?? callee)
  const value = receiver === null ? null : (typedTagSplitReading(receiver) ?? receiver)
  return value !== null && isCallSite(value) ? value : null
}

// Each call of a chain asks for every member chained after it, so the answers are kept per tree:
// the calls of a chain together take one step each rather than one walk to its end each.
function chainedOn(call: Node): Chain {
  let known = CHAINED.get(call.tree)
  if (known === undefined) {
    known = new Map()
    CHAINED.set(call.tree, known)
  }
  const walked: { readonly id: number; readonly member: string }[] = []
  let at = call
  let after = known.get(at.id)
  while (after === undefined) {
    const step = chainStep(at)
    if (step === null) {
      after = { members: [], last: at }
      known.set(at.id, after)
    } else {
      walked.push({ id: at.id, member: step.member })
      at = step.next
      after = known.get(at.id)
    }
  }
  for (const { id, member } of walked.reverse()) {
    after = { members: [member, ...after.members], last: after.last }
    known.set(id, after)
  }
  return after
}

// The next link of `call`'s chain: the member called on its result and the call of that member,
// seen through the parentheses and assertions that name no other value.
function chainStep(call: Node): { readonly member: string; readonly next: Node } | null {
  const read = outermostOf(call)
  const member = parentOf(read)
  if (member?.type !== "member_expression") return null
  if (member.childForFieldName("object")?.id !== read.id) return null
  const property = member.childForFieldName("property")
  const called = outermostOf(member)
  const next = callOfCallee(called)
  if (property === null || next === null || calledFunction(next)?.id !== called.id) return null
  return { member: property.text, next }
}

/** Whether `callee`, seen through what wraps it, is what a call or a `new` is made on. */
export function isCalledOrConstructed(callee: Node): boolean {
  if (callOfCallee(callee) !== null) return true
  const parent = parentOf(callee)
  return (
    parent?.type === "new_expression" && parent.childForFieldName("constructor")?.id === callee.id
  )
}

const VALUE_WRAPPERS: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "non_null_expression",
  "as_expression",
  "satisfies_expression",
  "type_assertion",
])

// The wrapper furthest out that holds `node` as the value it wraps, through the grouping the grammar
// split a typed tag's type arguments into and short of the end of a chain on a typed tag or a typed
// call that an `await` or operator written before the tag or the callee applies to.
export function outermostOf(node: Node): Node {
  let at = node
  while (!endsTypedChainInside(at)) {
    const split = typedTagSplitAround(at)
    const parent = parentOf(at)
    if (split !== null) at = split
    else if (
      parent !== null &&
      VALUE_WRAPPERS.has(parent.type) &&
      wrappedExpression(parent)?.id === at.id
    ) {
      at = parent
    } else break
  }
  return at
}

// CommonJS hands each module its own `module` and `exports`, and `require(…)` gives back another
// module's exports, any of which may be the workspace's.
const MODULE_WRAPPER_NAMES: ReadonlySet<string> = new Set(["module", "exports"])

function headBindingFlags(
  callee: Node,
): Pick<CallCandidate, "unboundHead" | "localHead" | "headParameter"> {
  const head = leadingName(callee)
  if (head === null) return {}
  const name = head.text
  const binding = bindingOf(head, name)
  if (binding !== null) {
    if (!isLocalHead(head)) return {}
    const headParameter = outermostParameterOf(binding, name)
    return { localHead: true, ...(headParameter === null ? {} : { headParameter }) }
  }
  if (MODULE_WRAPPER_NAMES.has(name)) return {}
  return name !== "require" || head.id === callee.id ? { unboundHead: true } : {}
}

function isLocalHead(head: Node | null): boolean {
  const binding = head === null ? null : bindingOf(head, head.text)
  return binding !== null && head !== null && !isModuleDeclaration(binding, head.text)
}

// The name the target spells first, read down the chain as `describeCallee` reads it.
function leadingName(callee: Node): Node | null {
  return descend(leadingNameIn(callee))
}

const leadingNameIn = walkedOnce(leadingNameReading)

function* leadingNameReading(node: Node): Descent<Node | null> {
  if (endsTypedChainInside(node)) return null
  if (node.type === "identifier" || node.type === "shorthand_property_identifier") return node
  const before = expressionBefore(node)
  return before === null ? null : yield* resultOf(leadingNameIn(before))
}

// The expression a link of a chain goes on from.
function expressionBefore(link: Node): Node | null {
  switch (link.type) {
    case "member_expression":
    case "subscript_expression":
      return link.childForFieldName("object")
    case "call_expression":
      return calledFunction(link)
    case "template_string":
      return typedTagOf(link)?.tag ?? null
    case "parenthesized_expression":
      return parenthesizedReceiver(link)
    case "binary_expression":
    case "sequence_expression":
      return typedTagSplitReading(link)
    case "as_expression":
    case "satisfies_expression":
    case "type_assertion":
    case "instantiation_expression":
    case "non_null_expression":
      return wrappedExpression(link)
    default:
      return null
  }
}

export function callSiteOf(call: Node): CallSiteRef | null {
  const parts = callParts(call)
  return parts === null ? null : siteOf(parts, calledAt(parts.callee))
}

function siteOf({ start }: CallParts, called: Called): CallSiteRef | null {
  const shape = shapeOf(called)
  return shape === null ? null : { target: shape.target, line: start.startPosition.row + 1 }
}

/**
 * A call by what it is handed and made on too, for the value it gives back. One in place of the
 * value keeps the target that value is spelled with.
 */
export function makingCallOf(
  call: Node,
  callsBack: number = CALLS_FOLLOWED_BACK,
  written: "held" | "in-place" = "held",
): CallSiteRef | null {
  const parts = callParts(call)
  if (parts === null) return null
  const called = calledToMake(parts.callee)
  const site = siteOf(parts, written === "held" ? called : calledAt(parts.callee))
  if (site === null) return null
  return {
    ...site,
    args: callArgumentsOf(call),
    ...(isLocalHead(leadingName(called.written)) ? { localHead: true } : {}),
    ...(callsBack === 1
      ? {}
      : {
          ...receiverOfMaker(called, callsBack - 1),
          ...calleeValueReadings(called, callsBack - 1),
        }),
  }
}

/**
 * What a call that makes a value is made on. A value is made one way: of a choice, by the first
 * side something says what it is of, or else by one the module binds.
 */
function calledToMake(callee: Node): Called {
  const sides = sidesCalled(callee)
  return (
    sides.find(isPlaced) ??
    sides.find(({ written }) => !isLocalHead(leadingName(written))) ??
    sides.at(-1) ??
    calledAt(callee)
  )
}

function isPlaced(called: Called): boolean {
  const { itself, receiver, base } = called
  const value = receiver ?? itself ?? (base === null ? null : rootOf(base))
  if (value === null) return false
  return (
    valueTypeOf(value) !== null || callGiving(value) !== null || awaitedCallGiving(value) !== null
  )
}

function receiverOfMaker(
  called: Called,
  callsBack: number,
): MakerReading & RootReading & Pick<CallSiteRef, "receiverType"> {
  const receiverType = receiverTypeOf(called)
  if (receiverType !== null) return { receiverType }
  return { ...receiverMakerOf(called, callsBack), ...rootReadings(called, callsBack) }
}

// Every call through a client asks for what the call that made it was handed.
const callArgumentsOf = oncePerNode((call): CallArguments => {
  const argsNode = callParts(call)?.argsNode ?? null
  const args = writtenArguments(argsNode)
  const paths = args.map(writtenPathOf)
  const required = args.map(requiredMemberOf)
  return {
    ...argumentsHanded(argsNode),
    ...(paths.some((path) => path !== null) ? { pathArgs: paths } : {}),
    ...(required.some((member) => member !== null) ? { requiredArgs: required } : {}),
  }
})

// A path is read by the module's imports, so one off a name a nearer scope binds is none.
function writtenPathOf(argument: Node): string | null {
  const path = readMemberPath(argument)
  if (path?.head.type !== "identifier") return null
  const { head, members } = path
  const binding = bindingOf(head, head.text)
  if (binding !== null && !isModuleDeclaration(binding, head.text)) return null
  return [head.text, ...members].join(".")
}

function requiredMemberOf(argument: Node): PackageReference | null {
  const { head, members } = readMembers(argument)
  const specifier = requireSpecifier(head)
  const source = specifier === null ? null : readStaticString(specifier)
  if (source === null) return null
  return { source, imported: "*", written: ["require", ...members].join(".") }
}

function argumentsHanded(argsNode: Node | null): CallArguments {
  const args = writtenArguments(argsNode).map(unwrapValue)
  return {
    argumentCount: args.length,
    literalArgs: args.map(literalOf),
    ...templateReadings(args),
    ...heldTextReadings(args),
    ...objectReadings(args),
  }
}

function literalOf(node: Node): string | null {
  switch (node.type) {
    case "number":
    case "true":
    case "false":
    case "null":
    case "undefined":
      return node.text
    case "string":
    case "template_string":
      return readStaticString(node)
    default:
      return null
  }
}

function stringValueOf(node: Node): string | null {
  return node.type === "string" || node.type === "template_string" ? readStaticString(node) : null
}

// `true`, `null` and `undefined` often leave an option out, so a member's text never spells one.
function memberValueOf(node: Node): string | null {
  return node.type === "number" ? node.text : stringValueOf(node)
}

/** A tagged template hands its tag the template's strings, then each substitution's value. */
function writtenArguments(argsNode: Node | null): Node[] {
  if (argsNode?.type !== "template_string") {
    return (argsNode?.namedChildren ?? []).filter(
      (arg): arg is Node => arg !== null && arg.type !== "comment",
    )
  }
  const values = argsNode.namedChildren.flatMap((child) => {
    if (child?.type !== "template_substitution") return []
    const value = child.namedChildren.find((each) => each !== null && each.type !== "comment")
    return value === undefined || value === null ? [] : [value]
  })
  return [argsNode, ...values]
}

function argumentReadings(
  args: readonly Node[],
): Pick<
  CallCandidate,
  | "templateArgs"
  | "objectArgs"
  | "objectTemplateArgs"
  | "constructedArgs"
  | "constructionArgs"
  | "outlineArgs"
  | "textCallArgs"
  | "openObjectArgs"
  | "objectCallArgs"
  | "returnedTextArgs"
  | "heldTextArgs"
> {
  const classes = args.map(constructedName)
  const constructions = args.map(constructionOf)
  const outlines = args.map((arg) => objectOutlineOf(arg))
  const calls = args.map(textCallOf)
  const objectCalls = args.map(objectCallOf)
  const returned = args.map(returnedTextOf)
  return {
    ...templateReadings(args),
    ...heldTextReadings(args),
    ...objectReadings(args),
    ...(classes.some((name) => name !== null) ? { constructedArgs: classes } : {}),
    ...(constructions.some((made) => made !== null) ? { constructionArgs: constructions } : {}),
    ...(outlines.some((outline) => outline !== null) ? { outlineArgs: outlines } : {}),
    ...(calls.some((call) => call !== null) ? { textCallArgs: calls } : {}),
    ...(objectCalls.some((call) => call !== null) ? { objectCallArgs: objectCalls } : {}),
    ...(returned.some((pieces) => pieces !== null) ? { returnedTextArgs: returned } : {}),
  }
}

function templateReadings(args: readonly Node[]): Pick<CallCandidate, "templateArgs"> {
  const templates = args.map(readTemplatePieces)
  return templates.some((pieces) => pieces !== null) ? { templateArgs: templates } : {}
}

function heldTextReadings(args: readonly Node[]): Pick<CallCandidate, "heldTextArgs"> {
  const texts = args.map((arg) => {
    const held = constantNamedBy(arg)
    return held === null ? null : heldTextOf(held)
  })
  return texts.some((pieces) => pieces !== null) ? { heldTextArgs: texts } : {}
}

const heldTextOf = oncePerNode((held) => writtenTextOf(unwrapValue(held)))

/** A string's text, or a template's around its substitutions. */
function writtenTextOf(value: Node): readonly string[] | null {
  const whole = stringValueOf(value)
  return whole === null ? readTemplatePieces(value) : [whole]
}

function objectReadings(
  args: readonly Node[],
): Pick<CallCandidate, "objectArgs" | "objectTemplateArgs" | "openObjectArgs"> {
  if (args.every((arg) => arg.type !== "object")) return {}
  const objects = args.map(objectMembersOf)
  const templates = objects.map((object) => object?.templates ?? null)
  const open = args.map((arg, index) => (objects[index] === null ? openObjectOf(arg) : null))
  return {
    ...(objects.some((object) => object !== null)
      ? { objectArgs: objects.map((object) => object?.values ?? null) }
      : {}),
    ...(templates.some((members) => members !== null) ? { objectTemplateArgs: templates } : {}),
    ...(open.some((object) => object !== null) ? { openObjectArgs: open } : {}),
  }
}

/** The call an argument is written as, where that call is handed an object literal. */
function objectCallOf(arg: Node): ObjectCall | null {
  if (arg.type !== "call_expression") return null
  const parts = callParts(arg)
  if (parts === null) return null
  if (writtenArguments(parts.argsNode).every((each) => unwrapValue(each).type !== "object")) {
    return null
  }
  const shape = describeCallee(parts.callee)
  return shape === null ? null : { target: shape.target, ...argumentsHanded(parts.argsNode) }
}

/** The construction an argument is written as, or the one a `const` it names holds. */
function constructionOf(arg: Node): Construction | null {
  const held = arg.type === "new_expression" ? arg : constantNamedBy(arg)
  return held === null ? null : constructionReading(unwrapValue(held))
}

// Every call handed the name of a `const` asks for what the `const` holds.
const constructionReading = oncePerNode((made): Construction | null => {
  const target = constructedName(made)
  if (target === null) return null
  return { target, ...outlinedArgumentsOf(callParts(made)?.argsNode ?? null) }
})

function outlinedArgumentsOf(argsNode: Node | null): OutlinedArguments {
  const outlines = writtenArguments(argsNode).map((each) => objectOutlineOf(unwrapValue(each)))
  return {
    ...argumentsHanded(argsNode),
    ...(outlines.some((outline) => outline !== null) ? { outlineArgs: outlines } : {}),
  }
}

/** The text a function written in place gives back, where it does nothing else. */
function returnedTextOf(arg: Node): readonly string[] | null {
  if (arg.type !== "arrow_function" && arg.type !== "function_expression") return null
  const body = arg.childForFieldName("body")
  const value = body?.type === "statement_block" ? returnedAlone(body) : body
  if (value === null || value === undefined) return null
  return writtenTextOf(unwrapValue(value))
}

function returnedAlone(body: Node): Node | null {
  const [statement, ...others] = body.namedChildren.filter((child) => child?.type !== "comment")
  if (statement?.type !== "return_statement" || others.length > 0) return null
  return firstNonCommentChild(statement)
}

/** The call an argument is written as, where that call is handed a string or a template. */
function textCallOf(arg: Node): TextCall | null {
  // A template is the call of its tag only where it is not the text a call is handed.
  if (arg.type === "template_string") return null
  const value = typedTagSplitReading(arg) ?? arg
  if (value.type !== "call_expression" && value.type !== "template_string") return null
  const parts = callParts(value)
  if (parts === null) return null
  const args = writtenArguments(parts.argsNode).map(unwrapValue)
  const templates = args.map(readTemplatePieces)
  const templated = templates.some((pieces) => pieces !== null)
  if (!templated && args.every((each) => stringValueOf(each) === null)) return null
  const shape = describeCallee(parts.callee)
  if (shape === null) return null
  return {
    target: shape.target,
    literalArgs: args.map(literalOf),
    ...(templated ? { templateArgs: templates } : {}),
  }
}

interface ObjectMembers {
  readonly values: Record<string, string | null>
  readonly templates: Record<string, readonly string[]> | null
}

function objectMembersOf(node: Node): ObjectMembers | null {
  if (node.type !== "object") return null
  const members = new Map<string, Node | null>()
  for (const member of node.namedChildren) {
    if (member === null || member.type === "comment") continue
    const reading = readMember(member)
    if (reading === "any-member") return null
    if (reading !== "no-member") members.set(reading[0], reading[1])
  }
  const values = new Map<string, string | null>()
  const templates = new Map<string, readonly string[]>()
  for (const [name, value] of members) {
    values.set(name, value === null ? null : memberValueOf(value))
    const pieces = value === null ? null : readTemplatePieces(value)
    if (pieces !== null) templates.set(name, pieces)
  }
  return {
    values: Object.fromEntries(values),
    templates: templates.size === 0 ? null : Object.fromEntries(templates),
  }
}

function openObjectOf(node: Node): OpenObject | null {
  if (node.type !== "object") return null
  const members = new Map<string, string | readonly string[] | null>()
  const settled = new Set<string>()
  for (const member of node.namedChildren) {
    if (member === null || member.type === "comment") continue
    const reading = readMember(member)
    if (reading === "any-member") settled.clear()
    else if (reading !== "no-member") {
      const [name, value] = reading
      const text = value === null ? null : (memberValueOf(value) ?? readTemplatePieces(value))
      members.set(name, text)
      settled.add(name)
    }
  }
  return { members: Object.fromEntries(members), settled: [...settled] }
}

/** How far down an outline follows an object into the objects it holds. */
const OUTLINE_DEPTH = 16

function objectOutlineOf(node: Node, depth: number = OUTLINE_DEPTH): ObjectOutline | null {
  if (node.type !== "object") return null
  if (depth === 0) return { members: {}, open: 1 }
  const members = new Map<string, Node | null>()
  let open = 0
  for (const member of node.namedChildren) {
    if (member === null || member.type === "comment") continue
    const reading = readMember(member)
    if (reading === "any-member") open++
    else if (reading !== "no-member") members.set(reading[0], reading[1])
  }
  const outlined = [...members].flatMap(([name, value]) =>
    value?.type === "undefined" ? [] : [[name, memberOutlineOf(value, depth - 1)] as const],
  )
  return { members: Object.fromEntries(outlined), ...(open > 0 ? { open } : {}) }
}

function memberOutlineOf(value: Node | null, depth: number): MemberOutline {
  switch (value?.type) {
    case "object":
      return objectOutlineOf(value, depth)
    case "array":
      if (depth === 0) return null
      return value.namedChildren.flatMap((element) =>
        element === null || element.type === "comment"
          ? []
          : [memberOutlineOf(unwrapValue(element), depth - 1)],
      )
    case "true":
    case "false":
      return value.type === "true"
    default:
      return null
  }
}

/**
 * A member's name and its value, read through the wrappers that keep it, or `null` for a method
 * or a shorthand property; `no-member` for `__proto__: null`, which leaves the object no
 * prototype; and `any-member` for a spread, a computed key or any other `__proto__: value`,
 * whose members a property lookup reads through.
 */
type MemberReading = readonly [name: string, value: Node | null] | "no-member" | "any-member"

function readMember(member: Node): MemberReading {
  switch (member.type) {
    case "shorthand_property_identifier":
      return [member.text, null]
    case "pair": {
      const name = memberName(member.childForFieldName("key"))
      if (name === null) return "any-member"
      const value = member.childForFieldName("value")
      const unwrapped = value === null ? null : unwrapValue(value)
      if (name === PROTOTYPE_KEY) return unwrapped?.type === "null" ? "no-member" : "any-member"
      return [name, unwrapped]
    }
    case "method_definition": {
      const name = memberName(member.childForFieldName("name"))
      return name === null ? "any-member" : [name, null]
    }
    default:
      return "any-member"
  }
}

const PROTOTYPE_KEY = "__proto__"

export function memberName(key: Node | null): string | null {
  switch (key?.type) {
    case "property_identifier":
      return key.text
    case "number": {
      const value = Number(key.text.replaceAll("_", ""))
      return Number.isNaN(value) ? null : String(value)
    }
    case "string":
      return readStaticString(key)
    default:
      return null
  }
}

interface CalleeShape {
  readonly target: string
  readonly dynamic: boolean
  readonly opaque: boolean
  /** The last segment the target holds as computed. */
  readonly computed?: ComputedSegment
}

interface ComputedSegment {
  /** The string its brackets write. */
  readonly key: string | null
  readonly before: ComputedSegment | undefined
  /** Whether its brackets write a string, or those of one before it do. */
  readonly written: boolean
}

function computedSegment(key: string | null, before?: ComputedSegment): ComputedSegment {
  return { key, before, written: key !== null || before?.written === true }
}

function computedKeysOf({ computed }: CalleeShape): Pick<CallCandidate, "computedKeys"> {
  if (computed?.written !== true) return {}
  const keys: (string | null)[] = []
  for (let at: ComputedSegment | undefined = computed; at !== undefined; at = at.before) {
    keys.push(at.key)
  }
  return { computedKeys: keys.reverse() }
}

const UNMODELLED_EXPRESSION: CalleeShape = {
  target: COMPUTED_TARGET_SEGMENT,
  dynamic: true,
  opaque: false,
  computed: computedSegment(null),
}

const META_PROPERTIES: ReadonlySet<string> = new Set(["import.meta", "new.target"])

export function wrappedExpression(node: Node): Node | null {
  return node.type === "type_assertion"
    ? (node.namedChildren.at(-1) ?? null)
    : firstNonCommentChild(node)
}

export function describeCallee(node: Node): CalleeShape | null {
  return descend(readCallee(node))
}

const readCallee = walkedOnce(calleeReading)

function* calleeReading(node: Node): Descent<CalleeShape | null> {
  if (endsTypedChainInside(node)) return UNMODELLED_EXPRESSION
  switch (node.type) {
    case "identifier":
    case "property_identifier":
    case "shorthand_property_identifier":
      return { target: node.text, dynamic: false, opaque: false }
    case "this":
      return { target: "this", dynamic: false, opaque: false }
    case "super":
      return { target: "super", dynamic: false, opaque: false }
    case "import":
      return { target: "import", dynamic: false, opaque: false }
    case "meta_property":
      return META_PROPERTIES.has(node.text)
        ? { target: node.text, dynamic: false, opaque: false }
        : UNMODELLED_EXPRESSION
    case "member_expression": {
      const object = childBelow(node, "object")
      const property = node.childForFieldName("property")
      const objectShape = object !== null ? yield* resultOf(readCallee(object)) : null
      const propertyStr = property !== null ? property.text : null
      if (objectShape === null || propertyStr === null) return null
      return { ...objectShape, target: `${objectShape.target}.${propertyStr}` }
    }
    case "subscript_expression": {
      const object = childBelow(node, "object")
      if (object === null) return null
      const inner = yield* resultOf(readCallee(object))
      if (inner === null) return null
      const segment = subscriptSegment(node)
      if (segment === null) {
        return {
          target: `${inner.target}.${COMPUTED_TARGET_SEGMENT}`,
          dynamic: true,
          opaque: false,
          computed: computedSegment(subscriptKey(node), inner.computed),
        }
      }
      return { ...inner, target: `${inner.target}.${segment}` }
    }
    case "parenthesized_expression": {
      const innerNode = parenthesizedReceiver(node)
      if (innerNode === null) return null
      const inner = yield* resultOf(readCallee(innerNode))
      if (inner === null) return null
      return { ...inner, dynamic: inner.dynamic || inner.opaque, opaque: false }
    }
    case "call_expression":
      return yield* resultOf(readResultOf(calledFunction(node)))
    case "template_string": {
      const typed = typedTagOf(node)
      return typed === null ? UNMODELLED_EXPRESSION : yield* resultOf(readResultOf(typed.tag))
    }
    case "as_expression":
    case "satisfies_expression":
    case "type_assertion":
    case "instantiation_expression": {
      const innerNode = wrappedExpression(node)
      return innerNode === null ? null : yield* resultOf(readCallee(innerNode))
    }
    case "non_null_expression":
      return yield* resultOf(readNonNull(node))
    case "binary_expression":
    case "sequence_expression": {
      const link = typedTagSplitReading(node)
      return link === null ? UNMODELLED_EXPRESSION : yield* resultOf(readCallee(link))
    }
    default:
      return node.text.length > 0 ? UNMODELLED_EXPRESSION : null
  }
}

// What a call gives back is known only at run time, so a receiver read off it is dynamic.
function* readResultOf(callee: Node | null): Descent<CalleeShape | null> {
  const inner = callee === null ? null : yield* resultOf(readCallee(callee))
  return inner === null ? null : { ...inner, dynamic: true, opaque: false }
}

// A pair holding more than its expression is read by its first fragment, the part its receiver
// parsed as.
function parenthesizedReceiver(node: Node): Node | null {
  const inner = throughParentheses(node)
  return inner.type === "parenthesized_expression" ? firstNonCommentChild(inner) : inner
}

function* readNonNull(node: Node): Descent<CalleeShape | null> {
  const innerNode = wrappedExpression(node)
  const inner = innerNode === null ? null : yield* resultOf(readCallee(innerNode))
  // A `!` the grammar inserted asserts nothing the source wrote.
  if (inner === null || node.lastChild?.isMissing === true) return inner
  if (inner.dynamic) return { ...inner, dynamic: true, opaque: false }
  return { ...inner, target: `${inner.target}!`, dynamic: false, opaque: true }
}
