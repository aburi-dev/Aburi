import { DEFAULT_EXPORT_QNAME, MODULE_SCOPE_QNAME } from "@aburi/core"
import type { ExtractionContext, SymbolCandidate, SymbolKind, Visibility } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { hasChildOfType, hasErrorChild, makeSourceRange } from "./ast-helpers"
import { writtenEndRow } from "./component-scripts"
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

/** Whether evaluating a value calls or constructs anything. */
export function runsOnEvaluation(value: Node): boolean {
  const pending = [value]
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (node.type === "call_expression" || node.type === "new_expression") return true
    pending.push(...evaluatedParts(node))
  }
  return false
}

const FUNCTION_VALUES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
])

// A function's code runs when it is called, and a class's methods and instance fields when it is
// constructed. Its heritage, decorators, computed keys, static fields and static blocks run where
// it is written.
function evaluatedParts(node: Node): Node[] {
  if (FUNCTION_VALUES.has(node.type)) return []
  const children = node.namedChildren.filter((child) => child !== null)
  if (node.type !== "method_definition" && !isInstanceField(node)) return children
  return children.filter((child) => EVALUATED_WITH_MEMBER.has(child.type))
}

const EVALUATED_WITH_MEMBER: ReadonlySet<string> = new Set(["decorator", "computed_property_name"])

function isInstanceField(node: Node): boolean {
  return node.type === "public_field_definition" && !hasChildOfType(node, "static")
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
  return scopeCandidate(code, ctx, COMPONENT_SCOPE)
}

/**
 * The default export of a component whose instance script runs nothing, which the compiler makes
 * all the same. It is the file, and its body the anchor, an empty statement that walks to nothing,
 * so the component's code is new to it, not a new Symbol.
 */
export function makeEmptyComponentCandidate(
  anchor: Node,
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  const { path, content } = ctx.file
  const breaks = content.match(/\n/g)?.length ?? 0
  const endLine = content.endsWith("\n") ? Math.max(breaks, 1) : breaks + 1
  return {
    ...scopeFields(ctx, COMPONENT_SCOPE),
    source: { file: path, startLine: 1, endLine, startColumn: null, endColumn: null },
    bodyNode: anchor,
    fullNode: anchor,
  }
}

interface Scope {
  readonly qname: string
  readonly kind: SymbolKind
  readonly visibility: Visibility
  readonly derivedBy: string
}

const COMPONENT_SCOPE: Scope = {
  qname: DEFAULT_EXPORT_QNAME,
  kind: "function",
  visibility: "public",
  derivedBy: COMPONENT_SCRIPT_DERIVED_BY,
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
    ...scopeFields(ctx, scope),
    source: { ...makeSourceRange(first, ctx), endLine: writtenEndRow(last) + 1 },
    bodyNode: first,
    fullNode: first,
    ...(rest.length > 0
      ? { mergedDeclarations: rest.map((piece) => ({ bodyNode: piece, fullNode: piece })) }
      : {}),
  }
}

type ScopeFields = Pick<
  SymbolCandidate<Node>,
  "id" | "kind" | "extKind" | "name" | "visibility" | "decorators" | "signature" | "derivedBy"
>

function scopeFields(ctx: ExtractionContext, scope: Scope): ScopeFields {
  return {
    id: makeTsSymbolId(ctx.file.path, scope.qname),
    kind: scope.kind,
    extKind: null,
    name: scope.qname,
    visibility: scope.visibility,
    decorators: [],
    signature: null,
    derivedBy: [scope.derivedBy],
  }
}
