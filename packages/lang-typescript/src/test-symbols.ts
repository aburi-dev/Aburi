import {
  chainCalls,
  readStaticString,
  unwrapValue,
  walkReceiverChain,
  writtenChildren,
} from "@aburi/core"
import { Unread } from "@aburi/tree-sitter-support"
import type { ExtractionContext, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { asFunctionValue, findChild, hasChildOfType, makeSourceRange } from "./ast-helpers"
import { handedFunctions, layOutBodies, writtenBody } from "./call-symbols"
import type { CandidateSink } from "./declaration-merge"
import { makeTsSymbolId, nestedQname } from "./qname"
import { isTrivialExpr } from "./rules"
import { boundAlone, boundBeforeTypedChain, writtenCallee } from "./typed-tag"

export const TEST_SUITE_DERIVED_BY = "test-suite"
export const TEST_CASE_DERIVED_BY = "test-case"

type Role = "describe" | "test" | "bench"

const ROOT_ROLES: ReadonlyMap<string, Role> = new Map([
  ["describe", "describe"],
  ["suite", "describe"],
  ["context", "describe"],
  ["xdescribe", "describe"],
  ["fdescribe", "describe"],
  ["xcontext", "describe"],
  ["it", "test"],
  ["test", "test"],
  ["specify", "test"],
  ["xit", "test"],
  ["fit", "test"],
  ["xtest", "test"],
  ["xspecify", "test"],
  ["bench", "bench"],
  ["Deno.test", "test"],
  ["Deno.bench", "bench"],
])

// Deno declares its tests and benchmarks on its own namespace, and takes a title as its options'
// `name` too, or as the name of the function it runs.
const DENO_ROOTS: ReadonlySet<string> = new Set(["Deno.test", "Deno.bench"])

// Each says how or whether the runner runs what it declares, never what it is.
const MODIFIERS: ReadonlySet<string> = new Set([
  "only",
  "skip",
  "todo",
  "concurrent",
  "sequential",
  "shuffle",
  "fails",
  "failing",
  "fixme",
  "fail",
  "serial",
  "parallel",
  "ignore",
])

// Each is called with a table or a condition, and what it returns declares the test.
const CALLED_MODIFIERS: ReadonlySet<string> = new Set([
  "each",
  "for",
  "skipIf",
  "runIf",
  "if",
  "todoIf",
])

interface DeclaredTest {
  readonly role: Role
  readonly root: string
  readonly call: Node
  /** The node a suite's body lists it by: the statement, or a concise arrow's whole body. */
  readonly written: Node
  readonly stem: string
  /** The argument that is its title and nothing else, which runs nothing. */
  readonly title: Node | null
}

export interface TestScope {
  readonly path: readonly string[]
  readonly seen: Map<string, number>
}

export function makeTestScope(): TestScope {
  return { path: [], seen: new Map() }
}

/** Adds what a statement declaring a test, a suite or a benchmark gives; false for any other. */
export function visitTestStatement(
  statement: Node,
  ctx: ExtractionContext,
  scope: TestScope,
  out: CandidateSink,
): boolean {
  const declared = testDeclaredBy(statement)
  if (declared === null) return false
  const unread = new Unread<ScopedTest>([{ test: declared, scope }])
  for (const { test, scope } of unread) {
    const path = [...scope.path, uniqueSegment(test.stem, scope)]
    const suite = test.role === "describe" ? suiteParts(test) : null
    out.add(testCandidate(test, path, suite, ctx))
    const inner: TestScope = { path, seen: new Map() }
    unread.add((suite?.nested ?? []).map((nested) => ({ test: nested, scope: inner })))
  }
  return true
}

interface ScopedTest {
  readonly test: DeclaredTest
  readonly scope: TestScope
}

function testCandidate(
  test: DeclaredTest,
  path: readonly string[],
  suite: SuiteParts | null,
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  const qname = nestedQname(path)
  const bodies = [...declaredWith(test), ...(suite?.bodies ?? handedFunctions(test.call))]
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "call",
    extKind: null,
    name: qname,
    visibility: "internal",
    decorators: [],
    signature: null,
    source: makeSourceRange(test.call, ctx),
    derivedBy: [`${suite === null ? TEST_CASE_DERIVED_BY : TEST_SUITE_DERIVED_BY}:${test.root}`],
    ...layOutBodies(bodies.sort(bySource), test.call),
  }
}

/** The nodes of a suite Symbol's call that declare Symbols of their own, by id. */
export function testsSplitFrom(symbol: SymbolCandidate<Node>): ReadonlySet<number> {
  const suite = symbol.derivedBy.some((entry) => entry.startsWith(`${TEST_SUITE_DERIVED_BY}:`))
  const test = suite ? testDeclaredByCall(symbol.fullNode, symbol.fullNode) : null
  if (test === null) return NOTHING_SPLIT
  return new Set(suiteParts(test).nested.map((nested) => nested.written.id))
}

const NOTHING_SPLIT: ReadonlySet<number> = new Set()

// What the call is handed beside its title and the functions it runs — options, a wrapped function,
// the table or condition of a call on its spine — is computed where the test is declared, so what
// it calls is the test's. The runner's own calls run nothing of it, and neither does a name.
function declaredWith(test: DeclaredTest): Node[] {
  const [own, ...spine] = chainCalls(test.call)
  const handed = writtenChildren(own === undefined ? null : argumentsOf(own)).filter(
    (argument) => argument.id !== test.title?.id && asFunctionValue(argument) === null,
  )
  const computed = spine.flatMap((step) => {
    const args = argumentsOf(step)
    // A tagged template's arguments are its template.
    return args === null ? [] : args.type === "arguments" ? writtenChildren(args) : [args]
  })
  return [...handed, ...computed].flatMap(runningParts)
}

// An object read as a body is an object Symbol's, which leaves the functions it holds to Symbols of
// their own; the runner calls an option's function, so each entry is walked as written instead.
function runningParts(argument: Node): Node[] {
  const value = unwrapValue(argument)
  if (value.type !== "object") return isTrivialExpr(value) ? [] : [argument]
  return writtenChildren(value).filter((entry) => {
    const held = entry.type === "pair" ? entry.childForFieldName("value") : entry
    return (
      held !== null &&
      !isTrivialExpr(unwrapValue(held)) &&
      held.type !== "shorthand_property_identifier"
    )
  })
}

function bySource(a: Node, b: Node): number {
  return a.startIndex - b.startIndex
}

function uniqueSegment(stem: string, scope: TestScope): string {
  const count = (scope.seen.get(stem) ?? 0) + 1
  scope.seen.set(stem, count)
  return count === 1 ? stem : `${stem}__${count}`
}

interface SuiteParts {
  /**
   * The statements of the suite's function that declare no test, and any other function its call is
   * handed. The function is not one: walked whole, it would take in every test it declares.
   */
  readonly bodies: readonly Node[]
  readonly nested: readonly DeclaredTest[]
}

function suiteParts(test: DeclaredTest): SuiteParts {
  const body = suiteFunctionBody(test.call)
  const handed = handedFunctions(test.call).filter((other) => other.id !== body?.id)
  const own: Node[] = []
  const nested: DeclaredTest[] = []
  for (const written of body === null ? [] : statementsOf(body)) {
    const child = testDeclaredBy(written)
    if (child === null) own.push(written)
    else nested.push(child)
  }
  return { bodies: [...own, ...handed], nested }
}

function suiteFunctionBody(call: Node): Node | null {
  for (const argument of writtenChildren(argumentsOf(call))) {
    const fn = asFunctionValue(argument)
    const body = fn === null ? null : writtenBody(fn)
    if (body !== null) return body
  }
  return null
}

function statementsOf(body: Node): Node[] {
  return body.type === "statement_block" ? writtenChildren(body) : [body]
}

function testDeclaredBy(written: Node): DeclaredTest | null {
  const expression = written.type === "expression_statement" ? onlyExpressionOf(written) : written
  if (expression === null) return null
  let value = unwrapValue(expression)
  const bound = boundBeforeTypedChain(value)
  if (bound !== null) {
    // TypeScript reads the operators the grammar bound to a typed callee around the whole chain.
    if (bound.type !== "await_expression" || !boundAlone(bound)) return null
  } else if (value.type === "await_expression") {
    const awaited = writtenChildren(value)[0]
    if (awaited === undefined) return null
    value = unwrapValue(awaited)
  }
  return value.type === "call_expression" ? testDeclaredByCall(value, written) : null
}

function onlyExpressionOf(statement: Node): Node | null {
  const [only, ...rest] = writtenChildren(statement)
  return only !== undefined && rest.length === 0 ? only : null
}

function testDeclaredByCall(call: Node, written: Node): DeclaredTest | null {
  const args = argumentsOf(call)
  if (args?.type !== "arguments" || isOptionalCall(call)) return null
  const callee = writtenCallee(call)
  const declaring = callee === null ? null : declaringChain(callee)
  if (declaring === null) return null
  const title = titleOf(writtenChildren(args), declaring.root)
  const slug = title === null ? "" : slugOf(title.text)
  if (title === null || slug === "") return null
  return {
    ...declaring,
    call,
    written,
    stem: `${declaring.role}__${slug}`,
    title: title.argument,
  }
}

// The grammar writes a call's `?.` as a token of its own, and a member's as an `optional_chain`.
function isOptionalCall(call: Node): boolean {
  return hasChildOfType(call, "?.")
}

function argumentsOf(call: Node): Node | null {
  return call.childForFieldName("arguments") ?? findChild(call, "arguments")
}

/**
 * The role and root name of a callee that declares a test: a root name, then the members and
 * calls that only say how the runner runs it.
 */
function declaringChain(callee: Node): { role: Role; root: string } | null {
  const { steps, root } = walkReceiverChain(callee)
  if (root.type !== "identifier") return null
  const links = steps.toReversed()
  let name = root.text
  let role = ROOT_ROLES.get(name)
  const head = links[0] === undefined ? null : memberName(links[0])
  if (head !== null && DENO_ROOTS.has(`${name}.${head}`)) {
    name = `${name}.${head}`
    role = ROOT_ROLES.get(name)
    links.shift()
  } else if (name === "test" && head === "describe") {
    // Playwright declares its suites on its `test`.
    role = "describe"
    links.shift()
  }
  if (role === undefined) return null
  let awaitingCall = false
  for (const link of links) {
    if (link.type === "call_expression") {
      if (!awaitingCall || isOptionalCall(link)) return null
      awaitingCall = false
      continue
    }
    const member = memberName(link)
    if (awaitingCall || member === null) return null
    if (CALLED_MODIFIERS.has(member)) awaitingCall = true
    else if (!MODIFIERS.has(member)) return null
  }
  return awaitingCall ? null : { role, root: name }
}

function memberName(link: Node): string | null {
  if (link.type !== "member_expression" || findChild(link, "optional_chain") !== null) return null
  const property = link.childForFieldName("property")
  return property?.type === "property_identifier" ? property.text : null
}

interface Title {
  readonly text: string
  /** The argument that is the title and nothing else. */
  readonly argument: Node | null
}

function titleOf(args: readonly Node[], root: string): Title | null {
  const [first, ...rest] = args
  if (first === undefined) return null
  const value = unwrapValue(first)
  const text = readStaticString(value)
  if (text !== null) return { text, argument: first }
  // A runner prints a function or a class handed as a title by its name. A name is read by its
  // spelling, so one that only holds a value, as a condition does (`test.skip(isMobile, "…")`), is
  // told apart by the function the test runs.
  const name = nameOf(value)
  if (name !== null) return rest.some(holdsFunction) ? { text: name, argument: first } : null
  if (!DENO_ROOTS.has(root)) return null
  const titled =
    value.type === "object"
      ? (nameOption(value) ?? rest.map(functionNameOf).find((n) => n !== null) ?? null)
      : functionNameOf(value)
  return titled === null ? null : { text: titled, argument: null }
}

function nameOf(value: Node): string | null {
  if (value.type === "identifier") return value.text
  if (value.type !== "member_expression" || memberName(value) !== "name") return null
  const object = value.childForFieldName("object")
  const named = object === null ? null : unwrapValue(object)
  return named?.type === "identifier" ? named.text : null
}

// A wrapper such as `fakeAsync(() => …)` hands the runner a function made of the one it is given.
function holdsFunction(argument: Node): boolean {
  const unread = new Unread([argument])
  for (const written of unread) {
    const value = unwrapValue(written)
    if (asFunctionValue(value) !== null) return true
    if (value.type === "call_expression") unread.add(writtenChildren(argumentsOf(value)))
  }
  return false
}

function nameOption(options: Node): string | null {
  for (const entry of writtenChildren(options)) {
    if (entry.type !== "pair") continue
    const key = entry.childForFieldName("key")
    const value = entry.childForFieldName("value")
    if (key === null || value === null) continue
    const spelled = key.type === "property_identifier" ? key.text : readStaticString(key)
    if (spelled === "name") return readStaticString(unwrapValue(value))
  }
  return null
}

function functionNameOf(argument: Node): string | null {
  const fn = asFunctionValue(argument)
  const name = fn?.childForFieldName("name") ?? null
  return name?.type === "identifier" ? name.text : null
}

const SLUG_CHARACTER = /[$\p{ID_Continue}]/u

// A slug holds no `__`, so neither the ordinal after one nor a registration's name can be spelled
// by a title.
function slugOf(title: string): string {
  let slug = ""
  let gap = false
  for (const ch of title.normalize("NFC")) {
    if (ch === "_" || !SLUG_CHARACTER.test(ch)) {
      gap = true
      continue
    }
    if (gap && slug.length > 0) slug += "_"
    slug += ch
    gap = false
  }
  return slug
}
