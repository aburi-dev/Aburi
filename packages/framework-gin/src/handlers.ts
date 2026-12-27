import {
  argumentsOf,
  bindingOf,
  calledFunction,
  canonicalText,
  isRecordedCall,
  literalOf,
  lookupName,
  type NamedFunction,
  readCallee,
  referredFunction,
  scopesOf,
  wholeText,
} from "@aburi/go-support"
import {
  type Ahead,
  joinAhead,
  line,
  NOTHING_AHEAD,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { ginFunctionOf } from "./gin"

/** The function that answers a route, and what runs ahead of it. */
export interface Answering {
  readonly handler: NamedFunction | null
  readonly ahead: Ahead
}

/** Reads the handlers a route is given, the last of which answers it. */
export function answeringBy(handlers: readonly Node[]): Answering {
  const last = handlers.at(-1)
  // What a list handed whole ends in answers, and nothing says what that is.
  if (last === undefined || last.type === SPREAD) {
    return { handler: null, ahead: aheadBy(handlers) }
  }
  const { handler, ahead } = answeredBy(last)
  return { handler, ahead: joinAhead([aheadBy(handlers.slice(0, -1)), ahead]) }
}

/** What gin makes a handler of a function with, which runs nothing of its own. */
const CONVERSIONS: ReadonlySet<string> = new Set(["HandlerFunc", "WrapF", "WrapH"])

const NAMES_FOLLOWED = 8

/**
 * The function that answers a route, read through what converts it, what wraps it and the names the
 * registering function holds it under; null for a function written in place, or one nothing names.
 */
function answeredBy(written: Node): Answering {
  const wrappers: string[] = []
  let node = throughParentheses(written)
  for (let followed = 0; followed < NAMES_FOLLOWED; followed++) {
    const held = isRecordedCall(node) ? handedTo(node) : valueHeldBy(node)
    if (held === null) break
    if (isRecordedCall(node) && !converts(node)) wrappers.push(calleeText(node))
    node = throughParentheses(held)
  }
  const handler = isRecordedCall(node) ? calledFunction(node) : referredFunction(node)
  return { handler, ahead: { names: wrappers, calls: [] } }
}

function converts(call: Node): boolean {
  return CONVERSIONS.has(ginFunctionOf(call) ?? "")
}

/** The one handler a call converts or wraps, `Auth(getUser)`; null for one that makes a handler. */
function handedTo(call: Node): Node | null {
  const args = argumentsOf(call)
  if (converts(call)) return args[0] ?? null
  const [only, ...more] = args.filter(isKnownFunction)
  return more.length > 0 ? null : (only ?? null)
}

/** Whether the file itself says that an expression is a function and no other value. */
function isKnownFunction(written: Node): boolean {
  const node = throughParentheses(written)
  if (node.type === "func_literal") return true
  const { file } = scopesOf(node.tree)
  if (node.type === "identifier") {
    const found = lookupName(scopesOf(node.tree), node, node.text)
    return found.where === "file" && found.declarations.some(isFunctionDeclaration)
  }
  if (node.type !== "selector_expression") return false
  const member = node.childForFieldName("field")?.text
  const { receiverType } = referredFunction(node) ?? {}
  return receiverType !== undefined && file.methods.has(`${receiverType}.${member}`)
}

function isFunctionDeclaration({ type }: Node): boolean {
  return type === "function_declaration"
}

/** What a name the registering function declares was given; null for a name of the file's. */
function valueHeldBy(node: Node): Node | null {
  if (node.type !== "identifier") return null
  const found = lookupName(scopesOf(node.tree), node, node.text)
  return found.where === "local" ? (bindingOf(found, node.text)?.value ?? null) : null
}

/**
 * Whether an expression can be what answers a route: a function written in place, a name of one, or
 * a call that may give one, as no body or query an HTTP client is handed can.
 */
export function mayBeHandler(written: Node): boolean {
  const node = throughParentheses(written)
  if (node.type === "func_literal" || isRecordedCall(node)) return true
  if (node.type === "selector_expression") return referredFunction(node) !== null
  if (node.type !== "identifier") return false
  const found = lookupName(scopesOf(node.tree), node, node.text)
  if (found.where === "file") return found.declarations.some(isFunctionDeclaration)
  if (found.where === "unbound") return !NO_FUNCTIONS.has(node.text)
  const value = valueHeldBy(node)
  return value !== null && throughParentheses(value).type === "func_literal"
}

const NO_FUNCTIONS: ReadonlySet<string> = new Set(["nil", "true", "false", "iota"])

/** What gin runs ahead of a handler: each by its text, and those a call of its name reaches. */
export function aheadBy(handlers: readonly Node[]): Ahead {
  return joinAhead(handlers.map(aheadByOne))
}

function aheadByOne(written: Node): Ahead {
  const node = throughParentheses(written)
  // Its body is the registering function's own.
  if (node.type === "func_literal") return NOTHING_AHEAD
  if (node.type === SPREAD) {
    return { names: writtenChildren(node).map((list) => `${canonicalText(list)}...`), calls: [] }
  }
  const run = isRecordedCall(node) && converts(node) ? (argumentsOf(node)[0] ?? node) : node
  const named = isRecordedCall(run) ? null : referredFunction(run)
  return {
    names: [spelled(node)],
    calls: named === null ? [] : [{ ...named, line: line(run) }],
  }
}

const SPREAD = "variadic_argument"

/** A handler as `middleware` names it: a call by its callee and each argument a literal or a name. */
function spelled(node: Node): string {
  if (!isRecordedCall(node)) return canonicalText(node)
  const args = argumentsOf(node).map((argument) =>
    isLiteralOrName(argument) ? canonicalText(argument) : "…",
  )
  return `${calleeText(node)}(${args.join(", ")})`
}

function calleeText(call: Node): string {
  return readCallee(call)?.segments.join(".") ?? ""
}

function isLiteralOrName(argument: Node): boolean {
  const node = throughParentheses(argument)
  return literalOf(node) !== null || NAMES.has(node.type)
}

const NAMES: ReadonlySet<string> = new Set(["identifier", "selector_expression"])

const ANY = "*"
const METHOD_CONSTANT = /^Method([A-Z][a-z]+)$/

/** The methods an expression names, one or a list of them, each upper-cased; any where it does not say. */
export function methodsNamed(written: Node): readonly string[] {
  const node = throughParentheses(written)
  const body = node.type === "composite_literal" ? node.childForFieldName("body") : null
  if (body === null) return [methodNamed(node) ?? ANY]
  const named = writtenChildren(body).map((element) => {
    const [value] = element.type === "literal_element" ? writtenChildren(element) : [element]
    return value === undefined ? null : methodNamed(value)
  })
  return named.length === 0 || named.includes(null) ? [ANY] : named.filter((each) => each !== null)
}

function methodNamed(node: Node): string | null {
  const text = wholeText(node)
  if (text !== null) return text === "" ? null : text.toUpperCase()
  if (node.type !== "selector_expression") return null
  const constant = node.childForFieldName("field")?.text ?? ""
  return METHOD_CONSTANT.exec(constant)?.[1]?.toUpperCase() ?? null
}
