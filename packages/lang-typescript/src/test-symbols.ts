import {
  chainCalls,
  readStaticString,
  unwrapValue,
  walkReceiverChain,
  writtenChildren,
} from "@aburi/core"
import type { ExtractionContext, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { asFunctionValue, findChild, makeSourceRange } from "./ast-helpers"
import { handedFunctions, layOutBodies, writtenBody } from "./call-symbols"
import type { CandidateSink } from "./declaration-merge"
import { makeTsSymbolId, nestedQname } from "./qname"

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
])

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
const CALLED_MODIFIERS: ReadonlySet<string> = new Set(["each", "for", "skipIf", "runIf"])

interface DeclaredTest {
  readonly role: Role
  readonly root: string
  readonly call: Node
  /** The node a suite's body lists it by: the statement, or a concise arrow's whole body. */
  readonly written: Node
  readonly stem: string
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
  const test = testDeclaredBy(statement)
  if (test === null) return false
  addTest(test, ctx, scope, out)
  return true
}

/** The nodes of a suite Symbol's call that declare Symbols of their own, by id. */
export function testsSplitFrom(symbol: SymbolCandidate<Node>): ReadonlySet<number> {
  const suite = symbol.derivedBy.some((entry) => entry.startsWith(`${TEST_SUITE_DERIVED_BY}:`))
  const test = suite ? testDeclaredByCall(symbol.fullNode, symbol.fullNode) : null
  if (test === null) return NOTHING_SPLIT
  return new Set(suiteParts(test).nested.map((nested) => nested.written.id))
}

const NOTHING_SPLIT: ReadonlySet<number> = new Set()

function addTest(
  test: DeclaredTest,
  ctx: ExtractionContext,
  scope: TestScope,
  out: CandidateSink,
): void {
  const path = [...scope.path, uniqueSegment(test.stem, scope)]
  const qname = nestedQname(path)
  const suite = test.role === "describe" ? suiteParts(test) : null
  const bodies = [...tablesOf(test.call), ...(suite?.bodies ?? handedFunctions(test.call))]
  out.add({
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
  })
  const inner: TestScope = { path, seen: new Map() }
  for (const child of suite?.nested ?? []) addTest(child, ctx, inner, out)
}

// A table or a condition is computed where the test is declared, so what it calls is the test's;
// the runner's own calls, and a title or an option, run nothing of it.
function tablesOf(call: Node): Node[] {
  return chainCalls(call)
    .slice(1)
    .flatMap((step) => argumentsOf(step) ?? [])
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
  const handed = handedFunctions(test.call).filter((fn) => fn.id !== body?.id)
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
  if (value.type === "await_expression") {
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
  if (args?.type !== "arguments") return null
  const callee = call.childForFieldName("function")
  const declaring = callee === null ? null : declaringChain(callee)
  if (declaring === null) return null
  const [first] = writtenChildren(args)
  const title = first === undefined ? null : titleOf(first)
  const slug = title === null ? "" : slugOf(title)
  if (slug === "") return null
  return { ...declaring, call, written, stem: `${declaring.role}__${slug}` }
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
  // Deno declares its tests on its own namespace, and Playwright its suites on its `test`.
  const head = links[0] === undefined ? null : memberName(links[0])
  if (name === "Deno" && head === "test") {
    name = "Deno.test"
    role = "test"
    links.shift()
  } else if (name === "test" && head === "describe") {
    role = "describe"
    links.shift()
  }
  if (role === undefined) return null
  let awaitingCall = false
  for (const link of links) {
    if (link.type === "call_expression") {
      if (!awaitingCall) return null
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

// A runner prints a function or a class handed as a title by its name.
function titleOf(argument: Node): string | null {
  const value = unwrapValue(argument)
  if (value.type === "identifier") return value.text
  if (value.type === "member_expression" && memberName(value) === "name") {
    const object = value.childForFieldName("object")
    const named = object === null ? null : unwrapValue(object)
    return named?.type === "identifier" ? named.text : null
  }
  return readStaticString(value)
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
