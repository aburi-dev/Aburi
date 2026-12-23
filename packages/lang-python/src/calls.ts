import {
  type Descent,
  descend,
  line,
  parentOf,
  resultOf,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import {
  type CallCandidate,
  type CallSiteRef,
  COMPUTED_TARGET_SEGMENT,
  type VocabRegistry,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { classInfoOf } from "./classes"
import {
  agreedType,
  boundAsAtModule,
  heldCallOf,
  type ImportedName,
  importOf,
  lookupName,
  type NameLookup,
  type Scope,
  type Scopes,
  scopesOf,
} from "./scopes"
import { stringPiecesOf } from "./strings"

/** How a callee reads as a target: its segments, and what its receiver starts from. */
export interface CalleeReading {
  readonly segments: readonly string[]
  /** The receiver, or the callee itself, is an expression no name spells. */
  readonly dynamic: boolean
  /** The name the target starts from; null where it starts from an expression or from `super()`. */
  readonly head: Node | null
  /** The target starts from `super()`, written as the segment `super`. */
  readonly throughSuper: boolean
  /** The call the callee's receiver is written as. */
  readonly receiverCall: Node | null
}

/** A call the walk records: every call but a `super()` whose result only a member is read off. */
export function isRecordedCall(node: Node): boolean {
  return node.type === "call" && !isSuperReceiver(node)
}

export function readCallee(call: Node): CalleeReading | null {
  const callee = call.childForFieldName("function")
  return callee === null ? null : descend(readExpression(callee, false))
}

export function callSiteOf(call: Node): CallSiteRef | null {
  const reading = readCallee(call)
  return reading === null ? null : { target: reading.segments.join("."), line: line(call) }
}

function* readExpression(written: Node, asReceiver: boolean): Descent<CalleeReading> {
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
      return {
        segments: [node.text],
        dynamic: false,
        head: node,
        throughSuper: false,
        receiverCall: null,
      }
    case "attribute": {
      const object = node.childForFieldName("object")
      const attribute = node.childForFieldName("attribute")
      if (object === null || attribute === null) return computed()
      const inner = yield* resultOf(readExpression(object, true))
      const receiver = throughParentheses(object)
      return {
        ...inner,
        segments: [...inner.segments, attribute.text],
        receiverCall: receiver.type === "call" && !isSuperCall(receiver) ? receiver : null,
      }
    }
    case "call": {
      if (asReceiver && isSuperCall(node)) {
        return {
          segments: ["super"],
          dynamic: false,
          head: null,
          throughSuper: true,
          receiverCall: null,
        }
      }
      const callee = node.childForFieldName("function")
      const inner = callee === null ? computed() : yield* resultOf(readExpression(callee, false))
      return { ...inner, dynamic: true, receiverCall: null }
    }
    case "subscript": {
      const value = node.childForFieldName("value")
      const inner = value === null ? computed() : yield* resultOf(readExpression(value, true))
      return {
        ...inner,
        segments: [...inner.segments, COMPUTED_TARGET_SEGMENT],
        dynamic: true,
        receiverCall: null,
      }
    }
    default:
      return computed()
  }
}

function computed(): CalleeReading {
  return {
    segments: [COMPUTED_TARGET_SEGMENT],
    dynamic: true,
    head: null,
    throughSuper: false,
    receiverCall: null,
  }
}

function isSuperCall(call: Node): boolean {
  const callee = call.childForFieldName("function")
  return callee !== null && callee.type === "identifier" && callee.text === "super"
}

function isSuperReceiver(call: Node): boolean {
  if (!isSuperCall(call)) return false
  const parent = parentThroughParentheses(call)
  return parent?.type === "attribute"
}

function parentThroughParentheses(node: Node): Node | null {
  let parent = parentOf(node)
  while (parent?.type === "parenthesized_expression") parent = parentOf(parent)
  return parent
}

export function readCall(call: Node): CallCandidate | null {
  const callee = readCallee(call)
  if (callee === null) return null
  const scopes = scopesOf(call.tree)
  const args = argumentsOf(call)
  const receiver = receiverOf(call, callee, scopes)
  return {
    target: callee.segments.join("."),
    line: line(call),
    argumentCount: args.length,
    inAwait: parentThroughParentheses(call)?.type === "await",
    inNew: false,
    literalArgs: args.map((arg) => (arg.kind === "positional" ? literalOf(arg.node) : null)),
    ...argumentReadings(args),
    ...(callee.dynamic ? { dynamicReceiver: true } : {}),
    ...receiver,
    ...chainedCallsOf(call),
  }
}

type ReceiverFields = Pick<
  CallCandidate,
  "receiverType" | "importedReceiver" | "receiverCall" | "unboundHead" | "localHead"
>

function receiverOf(call: Node, callee: CalleeReading, scopes: Scopes): ReceiverFields {
  const head = callee.head
  const inline = callee.receiverCall === null ? null : callSiteOf(callee.receiverCall)
  // The receiver is what that call gives back, which no type its callee is declared with says.
  if (inline !== null) {
    if (head === null) return { receiverCall: inline }
    return { ...headFlags(lookupName(scopes, head, head.text), true), receiverCall: inline }
  }
  if (callee.throughSuper) {
    const type = superclassAround(call, scopes)
    return type === null ? {} : { receiverType: type }
  }
  if (head === null) return {}
  const found = lookupName(scopes, head, head.text)
  const flags = headFlags(found, callee.segments.length > 1)
  const type = receiverTypeOf(head, found, callee.segments, scopes)
  if (type !== null) return { ...flags, receiverType: type }
  const held =
    callee.segments.length === 2 && found.where !== "unbound" ? heldCallOf(found.bindings) : null
  const site = held === null ? null : callSiteOf(held)
  return site === null ? flags : { ...flags, receiverCall: site }
}

function headFlags(found: NameLookup, member: boolean): ReceiverFields {
  if (found.where === "unbound") return { unboundHead: true }
  // An import a function writes binds a name of the function, which the module's imports resolve.
  const imported = found.bindings.length > 0 && importOf(found.bindings) !== null
  if (imported) return member ? { importedReceiver: true } : {}
  return found.where === "local" ? { localHead: true } : {}
}

function receiverTypeOf(
  head: Node,
  found: NameLookup,
  segments: readonly string[],
  scopes: Scopes,
): string | null {
  if (found.where === "unbound") return null
  const method = found.where === "local" ? receiverMethod(found.scope, head.text, found) : null
  if (method !== null) {
    const info = classInfoOf(method.owner)
    if (segments.length === 2) return boundAsAtModule(scopes, head, info.qualifiedName)
    const member = segments[1]
    if (segments.length !== 3 || member === undefined) return null
    return boundAsAtModule(scopes, head, info.memberTypes.get(member) ?? null)
  }
  if (segments.length !== 2 || importOf(found.bindings) !== null) return null
  return boundAsAtModule(scopes, head, agreedType(found.bindings))
}

function receiverMethod(
  scope: Scope,
  name: string,
  found: Extract<NameLookup, { where: "local" }>,
): NonNullable<Scope["method"]> | null {
  const method = scope.method
  if (method === null || method.receiver !== name) return null
  const [only, ...more] = found.bindings
  return more.length === 0 && only?.by === "parameter" ? method : null
}

// `super()` reads the class the function it is written in is defined in.
function superclassAround(call: Node, scopes: Scopes): string | null {
  for (let scope: Scope | null = scopes.scopeOf(call); scope !== null; scope = scope.parent) {
    if (scope.kind === "class" || scope.kind === "module") return null
    if (scope.method === null) continue
    const [first] = classInfoOf(scope.method.owner).bases
    return boundAsAtModule(scopes, call, first ?? null)
  }
  return null
}

function chainedCallsOf(call: Node): Pick<CallCandidate, "chainedCalls"> {
  const names: string[] = []
  for (let link = chainLinkOf(call); link !== null; link = chainLinkOf(link.next)) {
    names.push(link.name)
  }
  return names.length === 0 ? {} : { chainedCalls: names }
}

/** The member called on what a call gives back, `.order()` of `q.filter().order()`, and that call. */
interface ChainLink {
  readonly name: string
  readonly next: Node
}

// Every call of a chain reads the links above it, so a link is read once per tree.
const linksByTree = new WeakMap<Tree, Map<number, ChainLink | null>>()

function chainLinkOf(call: Node): ChainLink | null {
  let links = linksByTree.get(call.tree)
  if (links === undefined) {
    links = new Map()
    linksByTree.set(call.tree, links)
  }
  let link = links.get(call.id)
  if (link === undefined) {
    link = readChainLink(call)
    links.set(call.id, link)
  }
  return link
}

function readChainLink(call: Node): ChainLink | null {
  const member = parentThroughParentheses(call)
  if (member?.type !== "attribute") return null
  const object = member.childForFieldName("object")
  if (object === null || throughParentheses(object).id !== call.id) return null
  const next = parentThroughParentheses(member)
  const callee = next?.childForFieldName("function")
  const attribute = member.childForFieldName("attribute")
  if (next?.type !== "call" || callee === null || callee === undefined || attribute === null) {
    return null
  }
  return throughParentheses(callee).id === member.id ? { name: attribute.text, next } : null
}

interface Argument {
  readonly kind: "positional" | "keywords"
  readonly node: Node
  /** For `keywords`: each keyword argument by name, or null where `**` passes any. */
  readonly keywords?: ReadonlyMap<string, Node> | null
}

// Python hands a callee its keyword arguments as one mapping, so they read as one more argument
// holding them by name, as a call in TypeScript hands an options object.
function argumentsOf(call: Node): Argument[] {
  const list = call.childForFieldName("arguments")
  if (list === null) return []
  if (list.type === "generator_expression") return [{ kind: "positional", node: list }]
  const positional: Argument[] = []
  let keywords: Map<string, Node> | null = new Map()
  let keywordNode: Node | null = null
  for (const arg of writtenChildren(list)) {
    if (arg.type === "keyword_argument") {
      keywordNode ??= arg
      const name = arg.childForFieldName("name")
      const value = arg.childForFieldName("value")
      if (name !== null && value !== null) keywords?.set(name.text, value)
    } else if (arg.type === "dictionary_splat") {
      keywordNode ??= arg
      keywords = null
    } else {
      positional.push({ kind: "positional", node: arg })
    }
  }
  if (keywordNode === null) return positional
  return [...positional, { kind: "keywords", node: keywordNode, keywords }]
}

function argumentReadings(
  args: readonly Argument[],
): Pick<CallCandidate, "templateArgs" | "objectArgs" | "objectTemplateArgs"> {
  const templates = args.map((arg) => (arg.kind === "positional" ? templateOf(arg.node) : null))
  const objects = args.map(objectOf)
  const objectTemplates = args.map(objectTemplatesOf)
  return {
    ...(templates.some((t) => t !== null) ? { templateArgs: templates } : {}),
    ...(objects.some((o) => o !== null) ? { objectArgs: objects } : {}),
    ...(objectTemplates.some((o) => o !== null) ? { objectTemplateArgs: objectTemplates } : {}),
  }
}

/** A literal's value as a call's argument spells it: a string's text, a number or a constant as written. */
export function literalOf(written: Node): string | null {
  const node = throughParentheses(written)
  switch (node.type) {
    case "integer":
    case "float":
    case "true":
    case "false":
    case "none":
      return node.text
    case "string":
    case "concatenated_string": {
      const pieces = textPieces(node)
      if (pieces === null || pieces.length !== 1) return null
      return pieces[0] ?? null
    }
    default:
      return null
  }
}

/** An f-string's text around its substitutions; null for any other argument and for one without. */
function templateOf(written: Node): readonly string[] | null {
  const pieces = textPieces(throughParentheses(written))
  return pieces === null || pieces.length < 2 ? null : pieces
}

// A string's text split at each substitution, `["/users/", "/posts"]` for f"/users/{id}/posts";
// null for bytes and a template string, which are no `str`, and for a string the parser broke.
function textPieces(node: Node): string[] | null {
  const parts = node.type === "concatenated_string" ? writtenChildren(node) : [node]
  const out: string[] = [""]
  for (const part of parts) {
    if (part.type !== "string") return null
    const read = stringPiecesOf(part)
    if (read === null || read.kind.includes("b") || read.kind.includes("t")) return null
    for (const piece of read.pieces) {
      if (typeof piece === "string") out[out.length - 1] += piece
      else out.push("")
    }
  }
  return out
}

function objectOf(arg: Argument): Readonly<Record<string, string | null>> | null {
  const members = membersOf(arg)
  if (members === null) return null
  return Object.fromEntries([...members].map(([name, value]) => [name, literalOf(value)]))
}

function objectTemplatesOf(arg: Argument): Readonly<Record<string, readonly string[]>> | null {
  const members = membersOf(arg)
  if (members === null) return null
  const entries = [...members].flatMap(([name, value]): [string, readonly string[]][] => {
    const template = templateOf(value)
    return template === null ? [] : [[name, template]]
  })
  return entries.length === 0 ? null : Object.fromEntries(entries)
}

// A dict literal's entries by the key a lookup reads, a name written twice holding its last value;
// null for a dict a `**` spreads into, or one with a key that is not a string or a number.
function membersOf(arg: Argument): ReadonlyMap<string, Node> | null {
  if (arg.kind === "keywords") return arg.keywords ?? null
  const node = throughParentheses(arg.node)
  if (node.type !== "dictionary") return null
  const members = new Map<string, Node>()
  for (const entry of writtenChildren(node)) {
    if (entry.type !== "pair") return null
    const key = entry.childForFieldName("key")
    const value = entry.childForFieldName("value")
    const name = key === null ? null : literalOf(key)
    if (name === null || value === null || !isKeyLiteral(key)) return null
    members.set(name, value)
  }
  return members
}

function isKeyLiteral(key: Node | null): boolean {
  const node = key === null ? null : throughParentheses(key)
  return node?.type === "string" || node?.type === "concatenated_string" || node?.type === "integer"
}

/** The module and name a callee reads through the import that binds its head, or null. */
export function importedCalleeOf(call: Node): { module: string; exported: string } | null {
  const callee = readCallee(call)
  const head = callee?.head
  if (callee === undefined || callee === null || head === null || head === undefined) return null
  const found = lookupName(scopesOf(call.tree), head, head.text)
  if (found.where === "unbound") return null
  const imported = importOf(found.bindings)
  return imported === null ? null : importedPath(imported, callee.segments.slice(1))
}

// `import a.b` then `a.b.f()` reads `f` of `a.b`; `from a import b` then `b.f()` reads `f` of `a.b`.
function importedPath(
  imported: ImportedName,
  rest: readonly string[],
): { module: string; exported: string } | null {
  const path = imported.name === "*" ? rest : [imported.name, ...rest]
  const exported = path.at(-1)
  if (exported === undefined) return null
  const within = path.slice(0, -1)
  const module = imported.module.startsWith(".")
    ? [imported.module, ...within].join("/")
    : [imported.module, ...within].join(".")
  return { module, exported }
}

// What a call may read as an exit: the runtime's own, and what a configured plugin declares.
const EXITING_BUILTINS: ReadonlySet<string> = new Set(["exit", "quit"])

const EXITING_IMPORTS: ReadonlySet<string> = new Set([
  "sys\0exit",
  "os\0_exit",
  "os\0abort",
  "builtins\0exit",
  "builtins\0quit",
])

/** Whether the call never returns to its caller. */
export function callsExit(call: Node, exitCalls: Pick<VocabRegistry, "isExitCall">): boolean {
  const callee = readCallee(call)
  const head = callee?.head
  if (callee === null || callee === undefined || head === null || head === undefined) return false
  if (callee.segments.length === 1 && EXITING_BUILTINS.has(head.text)) {
    if (lookupName(scopesOf(call.tree), head, head.text).where === "unbound") return true
  }
  const imported = importedCalleeOf(call)
  if (imported === null) return false
  if (EXITING_IMPORTS.has(`${imported.module}\0${imported.exported}`)) return true
  return exitCalls.isExitCall(imported.module, imported.exported)
}
