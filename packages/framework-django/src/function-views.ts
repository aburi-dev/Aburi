import {
  argumentOf,
  argumentsOf,
  decoratorsAbove,
  methodsIn,
  NO_ARGUMENTS,
  type Node,
  type PythonFile,
  parametersOf,
  referredName,
  statementsRunBy,
} from "@aburi/python-support"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtKind, RouteDeclaration, SymbolClassification } from "@aburi/types"
import { DJANGO_PREFIX } from "./ext-kinds"
import { decoratingAhead, methodsLimitedTo } from "./guards"
import { exportedName } from "./names"

/** The functions and classes of Django and REST framework that make a response. */
const RESPONSES = /^(?:render|redirect|Response|[A-Z]\w*Response\w*)$/

/**
 * Reads a function as a view: one a decorator limits to some methods, which says so, or one that is
 * handed a `request` and returns a response, as most are written.
 */
export function functionView(definition: Node, file: PythonFile): SymbolClassification | null {
  const decorators = decoratorsAbove(definition)
  const limited = decorators.flatMap((decorator) => {
    const name = exportedName(referredName(decorator) ?? "", file)
    const limits = name === null ? null : methodsLimitedTo(name)
    if (name === null || limits === null) return []
    if (limits.kind === "own") return [{ name, methods: limits.methods }]
    const args = decorator.type === "call" ? argumentsOf(decorator) : NO_ARGUMENTS
    const listed = argumentOf(args, limits.parameter, 0)
    return [{ name, methods: listed === null ? ["GET"] : methodsIn(listed, file) }]
  })
  const [limit] = limited
  if (limit === undefined && !answersRequest(definition, file)) return null
  const ahead = decoratingAhead(decorators, file)
  const extKind = `${DJANGO_PREFIX}:view` as ExtKind
  return {
    extKind,
    derivedBy: `${extKind}:${limit?.name ?? "request"}`,
    confidence: limit === undefined ? "medium" : "high",
    ...(ahead.names.length === 0 ? {} : { middleware: ahead.names }),
    ...(ahead.calls.length === 0 ? {} : { calls: ahead.calls }),
    ...(limit === undefined ? {} : { routes: answering(limit.methods) }),
  }
}

function answering(methods: readonly string[]): RouteDeclaration[] {
  return [
    // A view answers only where a pattern names it.
    { kind: "scope", protocol: "http", at: [] },
    ...methods.map(
      (method): RouteDeclaration => ({ kind: "endpoint", protocol: "http", method, path: "/" }),
    ),
  ]
}

function answersRequest(definition: Node, file: PythonFile): boolean {
  const [first] = parametersOf(definition)
  const name = first?.type === "identifier" ? first : writtenChildren(first ?? definition)[0]
  const body = definition.childForFieldName("body")
  if (name?.text !== "request" || body === null) return false
  for (const { statement } of statementsRunBy(body, file)) {
    if (statement.type !== "return_statement") continue
    const [value] = writtenChildren(statement)
    const returned = value === undefined ? null : throughParentheses(value)
    if (returned?.type !== "call") continue
    const made = exportedName(referredName(returned) ?? "", file)
    if (made !== null && RESPONSES.test(made)) return true
  }
  return false
}
