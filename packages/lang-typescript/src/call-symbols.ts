import {
  chainCalls,
  prefixOperand,
  readStaticString,
  unwrapValue,
  walkReceiverChain,
  writtenChildren,
} from "@aburi/core"
import { Unread } from "@aburi/tree-sitter-support"
import {
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type ExtractionContext,
  INVOKED_FUNCTION_DERIVED_BY,
  type MergedDeclaration,
  type SymbolCandidate,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  asFunctionValue,
  findChild,
  firstNonCommentChild,
  functionBodyOf,
  makeSourceRange,
} from "./ast-helpers"
import { bindingOf, isModuleBinding } from "./name-binding"
import { makeTsSymbolId, nestedQname } from "./qname"
import {
  awaitedCallOf,
  boundAlone,
  boundBeforeTypedChain,
  callPastAssertions,
  endsAssertedChain,
  valuePastAssertions,
  writtenCallee,
} from "./typed-tag"

const PROMOTABLE_METHOD_NAMES: ReadonlySet<string> = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "options",
  "head",
  "all",
  "use",
  "route",
  "listen",
  "param",
  "engine",
  "set",
  "enable",
  "disable",
  // Fastify's: a plugin, a hook and the handlers for an error and an unmatched route.
  "register",
  "addHook",
  "setErrorHandler",
  "setNotFoundHandler",
  // Hono's handlers for an error and an unmatched route.
  "onError",
  "notFound",
])

// Hono's `on` takes the methods a route answers ahead of its path; an event listener's `on` takes
// an event and a listener, so only a path makes the call a registration.
const ROUTE_ON_METHODS = "on"

// `@koa/router`'s spelling of `delete`, and its route that sends a request elsewhere. A cache deletes
// by `del` and a response redirects too, neither from a route's path, or one behind the route's name,
// with more after it.
const ROUTES_FROM_A_PATH: ReadonlySet<string> = new Set(["del", "redirect"])

interface RunnerSpelling {
  readonly asAMethodOnly: boolean
  readonly fewestArguments: number
}

const ANY_SPELLING: RunnerSpelling = { asAMethodOnly: false, fewestArguments: 1 }
// Called bare, these names are RxJS's, Ramda's and lodash/fp's point-free builders, or an app's
// own wrapper.
const AS_A_METHOD: RunnerSpelling = { asAMethodOnly: true, fewestArguments: 1 }
// A listener comes after its event; lodash's `once(fn)`, handed the function alone, wraps it.
const AFTER_AN_EVENT: RunnerSpelling = { asAMethodOnly: false, fewestArguments: 2 }

// Each runs the function it is handed at once, or registers it to run later, by what the name
// means across the libraries that use it; read as wrappers, their callbacks would leave the code
// whose construction runs them.
const RUNS_OR_SCHEDULES_ITS_ARGUMENT: ReadonlyMap<string, RunnerSpelling> = new Map([
  ["then", AS_A_METHOD],
  ["catch", AS_A_METHOD],
  ["finally", AS_A_METHOD],
  ["setTimeout", ANY_SPELLING],
  ["setInterval", ANY_SPELLING],
  ["setImmediate", ANY_SPELLING],
  ["queueMicrotask", ANY_SPELLING],
  ["subscribe", ANY_SPELLING],
  ["on", AFTER_AN_EVENT],
  ["once", AFTER_AN_EVENT],
  ["addListener", AFTER_AN_EVENT],
  ["addEventListener", AFTER_AN_EVENT],
  ["effect", ANY_SPELLING],
  ["reaction", ANY_SPELLING],
  ["autorun", ANY_SPELLING],
  ["watch", ANY_SPELLING],
  ["map", AS_A_METHOD],
  ["flatMap", AS_A_METHOD],
  ["filter", AS_A_METHOD],
  ["find", AS_A_METHOD],
  ["some", AS_A_METHOD],
  ["every", AS_A_METHOD],
  ["forEach", AS_A_METHOD],
  ["reduce", AS_A_METHOD],
  ["$transaction", ANY_SPELLING],
  ["transaction", AS_A_METHOD],
])

export interface CallExtractionState {
  seen: Map<string, number>
}

export function makeCallExtractionState(): CallExtractionState {
  return { seen: new Map<string, number>() }
}

export function visitCallStatement(
  node: Node,
  ctx: ExtractionContext,
  state: CallExtractionState,
): SymbolCandidate<Node> | null {
  const call = firstCallExpression(node)
  if (call === null) return null
  const callee = writtenCallee(call)
  if (callee === null) return null
  const parsed = parseMemberCallee(callee)
  if (parsed === null) return null
  if (!isRegistration(parsed.method, call)) return null

  const receiver = receiverSegment(parsed.receiver)
  if (receiver === null) return null

  const path = registrationPath(call)
  const argsNode = argumentsOf(call)
  const names = path === null && argsNode !== null ? argumentNames(argsNode) : ""
  const discriminator = path !== null ? slugifyPath(path) : names

  const stem =
    discriminator === ""
      ? `${receiver}__${parsed.method}`
      : `${receiver}__${parsed.method}__${discriminator}`
  const ordinal = state.seen.get(stem) ?? 0
  state.seen.set(stem, ordinal + 1)
  const qname = nestedQname([`${stem}__d${ordinal}`])

  const handlers = registeredFunctions(call)
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "call",
    extKind: null,
    name: qname,
    visibility: "internal",
    decorators: [],
    signature: null,
    source: makeSourceRange(call, ctx),
    derivedBy: makeDerivedBy(parsed, path, names, handlers.length > 0),
    // Handed no function, the registration defers nothing: what it runs is the call, on import.
    ...layOutBodies(handlers.length > 0 ? handlers : [call], call),
  }
}

/** The functions handed directly to the calls on a value's spine that hand them back to run later. */
export function wrappedFunctions(value: Node): Node[] {
  const call = calledIn(value)
  return call === null ? [] : wrappedHandlers(call)
}

/** The arguments of those calls. */
export function wrappedArguments(value: Node): Node[] {
  const call = calledIn(value)
  return call === null
    ? []
    : wrappingCalls(call).flatMap((step) => writtenChildren(argumentsOf(step)))
}

/** Every function handed directly to a call on the value's spine, whatever the call does with it. */
export function handedFunctions(value: Node): Node[] {
  const call = calledIn(value)
  return call === null ? [] : inlineHandlers(call)
}

function calledIn(value: Node): Node | null {
  const call = valuePastAssertions(value)
  return call.type === "call_expression" ? call : null
}

export interface CallBodies {
  bodies: Node[]
  evidence: string[]
}

// The holder leads because the call runs where it is written; the functions follow so each is
// walked as a function of its own.
export function callBodies(value: Node, holder: Node): CallBodies {
  const awaitedCall = awaitedCallOf(valuePastAssertions(value))
  const call = awaitedCall ?? callPastAssertions(value)
  if (call === null) return { bodies: [], evidence: [] }
  // An invoked function runs whether or not its result is awaited. An awaited call's value is what
  // it resolves to, not a function wrapping the ones it is handed, so the functions it is handed are
  // walked with the call, not as functions of their own.
  const invoked = invokedBody(call)
  const handed = awaitedCall === null ? wrappedHandlers(call) : []
  return {
    bodies: [holder, ...(invoked === null ? [] : [invoked]), ...handed],
    evidence: [
      ...(invoked === null ? [] : [INVOKED_FUNCTION_DERIVED_BY]),
      ...(handed.length === 0 ? [] : [CALL_ARGUMENT_FUNCTION_DERIVED_BY]),
    ],
  }
}

export function layOutBodies(
  bodies: readonly Node[],
  declaration: Node,
): Pick<SymbolCandidate<Node>, "bodyNode" | "fullNode" | "mergedDeclarations"> {
  const [lead, ...rest] = bodies
  const merged = rest.map(
    (body): MergedDeclaration<Node> => ({ bodyNode: body, fullNode: declaration }),
  )
  return {
    bodyNode: lead ?? null,
    fullNode: declaration,
    ...(merged.length > 0 ? { mergedDeclarations: merged } : {}),
  }
}

function inlineHandlers(call: Node): Node[] {
  return functionsHandedTo(chainCalls(call), false)
}

// A registration runs the functions an object or array written in its arguments holds as it runs
// those it is handed directly: a hook among a route's options is the route's as its handler is.
function registeredFunctions(call: Node): Node[] {
  return functionsHandedTo(chainCalls(call), true)
}

function wrappedHandlers(call: Node): Node[] {
  return functionsHandedTo(wrappingCalls(call), false)
}

function wrappingCalls(call: Node): Node[] {
  return chainCalls(call).filter((step) => !runsOrSchedulesItsArgument(step))
}

function runsOrSchedulesItsArgument(call: Node): boolean {
  const written = writtenCallee(call)
  const callee = written === null ? null : calleeName(unwrapValue(written))
  const spelling = callee === null ? undefined : RUNS_OR_SCHEDULES_ITS_ARGUMENT.get(callee.name)
  if (callee === null || spelling === undefined) return false
  if (spelling.asAMethodOnly && !callee.method) return false
  return writtenChildren(argumentsOf(call)).length >= spelling.fewestArguments
}

function calleeName(callee: Node): { name: string; method: boolean } | null {
  switch (callee.type) {
    case "identifier":
      return { name: callee.text, method: false }
    case "member_expression": {
      const property = callee.childForFieldName("property")
      return property === null ? null : { name: property.text, method: true }
    }
    case "subscript_expression": {
      const index = callee.childForFieldName("index")
      const name = index === null ? null : readStaticString(unwrapValue(index))
      return name === null ? null : { name, method: true }
    }
    default:
      return null
  }
}

function functionsHandedTo(steps: readonly Node[], throughLiterals: boolean): Node[] {
  const bodies: Node[] = []
  const collect = (node: Node | null): void => {
    if (node === null) return
    const handler = asFunctionValue(node)
    if (handler !== null) {
      const body = writtenBody(handler)
      if (body !== null) bodies.push(body)
      return
    }
    if (!throughLiterals) return
    const value = unwrapValue(node)
    if (value.type === "array") for (const element of value.namedChildren) collect(element)
    if (value.type !== "object") return
    for (const entry of value.namedChildren) {
      if (entry?.type === "pair") collect(entry.childForFieldName("value"))
      const body = entry?.type === "method_definition" ? writtenBody(entry) : null
      if (body !== null) bodies.push(body)
    }
  }
  for (const step of steps) {
    for (const argument of argumentsOf(step)?.namedChildren ?? []) collect(argument)
  }
  return bodies.sort((a, b) => a.startIndex - b.startIndex)
}

function invokedBody(call: Node): Node | null {
  const last = chainCalls(call).at(-1)
  const callee = last === undefined ? null : writtenCallee(last)
  const invoked = callee === null ? null : asFunctionValue(callee)
  return invoked === null ? null : writtenBody(invoked)
}

// A body of no width is the parser's stand-in for one that was not written.
export function writtenBody(fn: Node): Node | null {
  const body = functionBodyOf(fn)
  return body === null || body.text.length === 0 ? null : body
}

interface MemberCall {
  receiver: string
  method: string
  chained: boolean
}

function parseMemberCallee(callee: Node): MemberCall | null {
  if (callee.type !== "member_expression") return null
  const property = callee.childForFieldName("property")
  if (property === null) return null
  const method = property.text
  if (method.length === 0) return null

  const object = callee.childForFieldName("object")
  if (object === null) return null

  const root = rootReceiver(object)
  if (root === null) return null
  return { receiver: root.name, method, chained: root.chained }
}

// A name through an index would drop what the index picks (`routers["admin"].get` and
// `routers["user"].get` alike). A statement read here is at module scope, where `this` is
// `undefined` in an ES module, `module.exports` in CommonJS and the global object in a script:
// never an app or a router.
function rootReceiver(node: Node): { name: string; chained: boolean } | null {
  const { steps, root } = walkReceiverChain(node)
  if (root.type !== "identifier" || root.text.length === 0) return null
  if (steps.some((step) => step.type === "subscript_expression")) return null
  return { name: root.text, chained: steps.some((step) => step.type === "call_expression") }
}

function isRegistration(method: string, call: Node): boolean {
  if (PROMOTABLE_METHOD_NAMES.has(method)) return true
  if (method === ROUTE_ON_METHODS) return routesOn(call)
  return ROUTES_FROM_A_PATH.has(method) && routesFromAPath(writtenChildren(argumentsOf(call)))
}

function routesFromAPath(args: readonly Node[]): boolean {
  const [first, ...rest] = args
  const isName = first !== undefined && readStaticString(unwrapValue(first)) !== null
  return opensWithPath(args) || (isName && opensWithPath(rest))
}

function opensWithPath([path, ...answers]: readonly Node[]): boolean {
  if (path === undefined || answers.length === 0) return false
  return writesRoutePaths(path) || putsPathTogether(path)
}

function routesOn(call: Node): boolean {
  return opensWithRoutePath(writtenChildren(argumentsOf(call)).slice(1))
}

function opensWithRoutePath([path, ...answers]: readonly Node[]): boolean {
  return path !== undefined && answers.length > 0 && writesRoutePaths(path)
}

function writesRoutePaths(value: Node): boolean {
  const unread = new Unread([value])
  for (const written of unread) {
    const path = unwrapValue(written)
    if (path.type === "array") {
      const entries = writtenChildren(path)
      if (entries.length === 0) return false
      unread.add(entries)
    } else if (
      !isRoutePath(path.type === "identifier" ? moduleConstString(path) : readStaticString(path))
    ) {
      return false
    }
  }
  return true
}

/** Whether a path is made of parts, one of which says that it is a path: `${BASE}/users`. */
function putsPathTogether(value: Node): boolean {
  const written = unwrapValue(value)
  const made = written.type === "identifier" ? moduleConstValue(written) : written
  if (made === null || readStaticString(made) !== null) return false
  const unread = new Unread([made])
  for (const each of unread) {
    const part = unwrapValue(each)
    if (part.type === "binary_expression" && part.childForFieldName("operator")?.type === "+") {
      unread.add(writtenChildren(part))
    } else if (part.type === "template_string") {
      unread.add(writtenChildren(part).filter(({ type }) => type === "string_fragment"))
    } else if (part.type === "string_fragment" ? part.text.includes("/") : holdsSlash(part)) {
      return true
    }
  }
  return false
}

function holdsSlash(part: Node): boolean {
  return readStaticString(part)?.includes("/") === true
}

// `*` alone is Hono's path for every request; an event name never opens with `/`.
function isRoutePath(text: string | null): boolean {
  return text !== null && (text.startsWith("/") || text === "*")
}

/** The string a module-level `const` binds the name to, where the literal writes it whole. */
function moduleConstString(name: Node): string | null {
  const value = moduleConstValue(name)
  return value === null ? null : readStaticString(value)
}

/** What a module-level `const` binds the name to. */
function moduleConstValue(name: Node): Node | null {
  const binding = bindingOf(name, name.text)
  const [declarator, ...others] = binding?.declarations ?? []
  if (binding === null || !isModuleBinding(binding) || others.length > 0) return null
  const declaration = declarator?.type === "variable_declarator" ? declarator.parent : null
  if (declaration?.type !== "lexical_declaration") return null
  if (declaration.childForFieldName("kind")?.type !== "const") return null
  const value = declarator?.childForFieldName("value")
  return value === null || value === undefined ? null : unwrapValue(value)
}

// `void` marks a call whose promise is left unawaited on purpose; the call registers all the same.
function firstCallExpression(exprStatement: Node): Node | null {
  for (const child of exprStatement.namedChildren) {
    if (child === null) continue
    const bound = boundBeforeTypedChain(child)
    if (
      child.type === "call_expression" &&
      !endsAssertedChain(child) &&
      (bound === null || (registersThrough(bound) && boundAlone(bound)))
    ) {
      return child
    }
    const inner = registersThrough(child) ? prefixOperand(child) : null
    if (inner !== null && inner.type === "call_expression") return inner
  }
  return null
}

function registersThrough(prefix: Node): boolean {
  return (
    prefix.type === "await_expression" ||
    (prefix.type === "unary_expression" && prefix.childForFieldName("operator")?.type === "void")
  )
}

function argumentsOf(call: Node): Node | null {
  return call.childForFieldName("arguments") ?? findChild(call, "arguments")
}

function registrationPath(call: Node): string | null {
  let path: string | null = null
  let at = Number.POSITIVE_INFINITY
  for (const step of chainCalls(call)) {
    const callee = writtenCallee(step)
    if (callee === null || unwrapValue(callee).type !== "member_expression") continue
    const args = argumentsOf(step)
    // The chain is walked outermost first, so the earliest-written list comes last.
    if (args === null || args.startIndex >= at) continue
    const literal = stringLiteralArg(args, pathArgumentIndex(step, callee))
    if (literal === null || literal === "") continue
    path = literal
    at = args.startIndex
  }
  return path
}

function pathArgumentIndex(call: Node, callee: Node): number {
  const method = unwrapValue(callee).childForFieldName("property")?.text
  return method === ROUTE_ON_METHODS && routesOn(call) ? 1 : 0
}

function stringLiteralArg(argsNode: Node, index: number): string | null {
  const argument = writtenChildren(argsNode)[index]
  return argument === undefined ? null : readStaticString(unwrapValue(argument))
}

function argumentNames(argsNode: Node): string {
  const names: string[] = []
  for (const argument of argsNode.namedChildren) {
    if (argument === null) continue
    const name = referenceName(argument)
    if (name !== null) names.push(name)
  }
  return names.join("$")
}

function referenceName(node: Node): string | null {
  const members: string[] = []
  for (let at: Node | null = node; at !== null; ) {
    const value: Node = unwrapValue(at)
    switch (value.type) {
      case "identifier":
        if (value.text.length === 0) return null
        return [slugifyName(value.text), ...members.reverse()].join("_")
      case "call_expression":
        at = value.childForFieldName("function")
        break
      case "new_expression":
        at = value.childForFieldName("constructor")
        break
      case "spread_element":
        at = firstNonCommentChild(value)
        break
      case "member_expression": {
        const property = value.childForFieldName("property")
        if (property === null || property.text.length === 0) return null
        members.push(slugifyName(property.text))
        at = value.childForFieldName("object")
        break
      }
      default:
        return null
    }
  }
  return null
}

function slugifyName(name: string): string {
  return toNfc(Array.from(name, (ch) => foldChar(ch, SEGMENT_PART)).join(""))
}

const SEGMENT_START = /[$_\p{ID_Start}]/u
const SEGMENT_PART = /[$\p{ID_Continue}]/u

function foldChar(ch: string, allowed: RegExp): string {
  return allowed.test(ch) ? ch : "_"
}

function toNfc(value: string): string {
  return value.normalize("NFC")
}

function slugifyPath(path: string): string {
  let out = ""
  for (const ch of path) {
    out += ch === "/" ? "$" : ch === ":" ? "Z" : foldChar(ch, SEGMENT_PART)
  }
  return toNfc(out)
}

function receiverSegment(name: string): string | null {
  if (name.length === 0) return null
  return toNfc(
    Array.from(name, (ch, i) => foldChar(ch, i === 0 ? SEGMENT_START : SEGMENT_PART)).join(""),
  )
}

function makeDerivedBy(
  parsed: MemberCall,
  path: string | null,
  names: string,
  hasInlineHandler: boolean,
): string[] {
  const tags: string[] = [`call-statement:${parsed.receiver}.${parsed.method}`]
  if (parsed.chained) tags.push("chained-call")
  if (path !== null) tags.push(`path-literal:${path}`)
  else if (names !== "") tags.push(`argument-names:${names}`)
  if (hasInlineHandler) tags.push("inline-handler")
  return tags
}
