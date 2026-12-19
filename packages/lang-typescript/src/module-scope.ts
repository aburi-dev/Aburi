import { DEFAULT_EXPORT_QNAME, MODULE_SCOPE_QNAME } from "@aburi/core"
import type { ExtractionContext, SymbolCandidate, SymbolKind, Visibility } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { hasErrorChild, makeSourceRange, walkDescendants } from "./ast-helpers"
import { makeTsSymbolId } from "./qname"

const MODULE_SCOPE_DERIVED_BY = "module-scope"

export const COMPONENT_SCRIPT_DERIVED_BY = "component-script"

const CONTROL_STATEMENTS: ReadonlySet<string> = new Set([
  "if_statement",
  "for_statement",
  "for_in_statement",
  "while_statement",
  "do_statement",
  "try_statement",
  "switch_statement",
  "labeled_statement",
  "statement_block",
  "throw_statement",
  "with_statement",
])

export function isControlStatement(node: Node): boolean {
  return CONTROL_STATEMENTS.has(node.type)
}

export function runsCode(statement: Node): boolean {
  // A statement the parser recovered is what is left of something else, often a declaration.
  if (hasErrorChild(statement)) return false
  return !isDirective(statement)
}

const DEFERRED_CODE: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
  "class",
])

/** Whether evaluating a value calls or constructs anything, the functions written in it aside. */
export function runsOnEvaluation(value: Node): boolean {
  const reached = walkDescendants(value, { descend: (node) => !DEFERRED_CODE.has(node.type) })
  for (const node of reached) {
    if (node.type === "call_expression" || node.type === "new_expression") return true
  }
  return false
}

// A lone string is a directive (`"use client"`) or evaluates to nothing; either way it runs no code.
function isDirective(statement: Node): boolean {
  if (statement.type !== "expression_statement") return false
  const parts = statement.namedChildren.filter(
    (child): child is Node => child !== null && child.type !== "comment",
  )
  return parts.length === 1 && parts[0]?.type === "string"
}

export function makeModuleScopeCandidate(
  statements: readonly Node[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  return scopeCandidate(statements, ctx, {
    qname: MODULE_SCOPE_QNAME,
    kind: "module",
    visibility: "internal",
    derivedBy: MODULE_SCOPE_DERIVED_BY,
  })
}

/**
 * A component's default export, which the compiler makes a function of its instance script: the
 * code that runs each time the component is created, as `<module>` holds what runs once.
 */
export function makeComponentScopeCandidate(
  code: readonly Node[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  return scopeCandidate(code, ctx, {
    qname: DEFAULT_EXPORT_QNAME,
    kind: "function",
    visibility: "public",
    derivedBy: COMPONENT_SCRIPT_DERIVED_BY,
  })
}

interface Scope {
  readonly qname: string
  readonly kind: SymbolKind
  readonly visibility: Visibility
  readonly derivedBy: string
}

/** One Symbol of code written in pieces, each piece a body of its own, in source order. */
function scopeCandidate(
  pieces: readonly Node[],
  ctx: ExtractionContext,
  scope: Scope,
): SymbolCandidate<Node> | null {
  const [first, ...rest] = pieces
  const last = rest.at(-1) ?? first
  if (first === undefined || last === undefined) return null
  return {
    id: makeTsSymbolId(ctx.file.path, scope.qname),
    kind: scope.kind,
    extKind: null,
    name: scope.qname,
    visibility: scope.visibility,
    decorators: [],
    signature: null,
    source: { ...makeSourceRange(first, ctx), endLine: last.endPosition.row + 1 },
    derivedBy: [scope.derivedBy],
    bodyNode: first,
    fullNode: first,
    ...(rest.length > 0
      ? { mergedDeclarations: rest.map((piece) => ({ bodyNode: piece, fullNode: piece })) }
      : {}),
  }
}
