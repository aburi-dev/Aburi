import { compareBy, DEFAULT_EXPORT_QNAME, type Descent, descend, unwrapValue } from "@aburi/core"
import {
  AMBIENT_DECLARATION_DERIVED_BY,
  EXPORT_DEFAULT_DERIVED_BY,
  type ExtractionContext,
  type SymbolCandidate,
} from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import {
  AMBIENT_DECLARATION_TYPE,
  asClassValue,
  asFunctionValue,
  findChild,
  firstNonCommentChild,
  functionBodyOf,
  functionExtentOf,
  inAmbientContext,
  isExportAssignment,
  makeSourceRange,
  nameFieldText,
} from "./ast-helpers"
import {
  type CallExtractionState,
  callBodies,
  layOutBodies,
  makeCallExtractionState,
  visitCallStatement,
} from "./call-symbols"
import { makingCallOf } from "./callee"
import {
  addClassAndMembers,
  addNamedClass,
  classMemberCandidates,
  makeClassCandidate,
} from "./class-candidates"
import { type ComponentReading, componentOf, scriptHolding } from "./component-scripts"
import { type CandidateSink, makeCandidateSink } from "./declaration-merge"
import { declaredOrDefaultQname } from "./declared-name"
import { readDecorators } from "./decorators"
import {
  exportEvidence,
  exportVisibility,
  isDefaultExport,
  isDefaultExportStatement,
  promoteDetachedExports,
  statementExportEvidence,
  topLevelVisibility,
} from "./export-evidence"
import { givenMembersOf, membersGivenToExports } from "./given-members"
import { readLeadingJsDoc } from "./leading-jsdoc"
import { type MemberAssignment, memberAssignmentOf } from "./member-assignments"
import {
  isControlStatement,
  makeComponentScopeCandidate,
  makeEmptyComponentCandidate,
  makeModuleScopeCandidate,
  runsCode,
  runsOnEvaluation,
} from "./module-scope"
import { assignedValueName } from "./name-binding"
import { defaultExportQname, makeTsSymbolId, nestedQname } from "./qname"
import { returnedValueOf } from "./returned-value"
import { buildSignature } from "./signature"
import { makeTestScope, type TestScope, visitTestStatement } from "./test-symbols"
import {
  ENUM_SHAPE,
  INTERFACE_SHAPE,
  makeSignaturelessCandidate,
  makeTypeDeclarationCandidate,
  TYPE_ALIAS_SHAPE,
} from "./type-candidates"
import { arrowReadingOf, callOf } from "./typed-tag"
import { elementBodies, makeVariableCandidates } from "./variable-candidates"

export function extractSymbols(tree: Tree, ctx: ExtractionContext): SymbolCandidate<Node>[] {
  const root = tree.rootNode
  if (root === null) return []
  const out = makeCandidateSink()
  const component = componentOf(tree)
  const state: FileState = {
    calls: makeCallExtractionState(),
    tests: makeTestScope(),
    moduleScope: [],
    inInstanceScript: instanceScriptTest(component),
    unwalkedValues: [],
  }
  for (const stmt of root.namedChildren) {
    if (stmt !== null) descend(visitStatement(stmt, ctx, [], out, state))
  }
  const given = membersGivenToExports(root)
  for (const candidate of scopeCandidates(state, ctx))
    out.add(candidate.kind === "module" ? { ...candidate, ...given } : candidate)
  const symbols = promoteDetachedExports(root, out.list())
  const empty = component === null ? null : emptyComponentCandidate(root, component, symbols, ctx)
  const listed = empty === null ? symbols : [...symbols, empty].sort(compareBy((s) => s.id))
  return listed.map(withReturnedValue)
}

// A component's instance script runs each time the component is created, so the code in it that no
// Symbol of its own walks is the component's: a value as much as a statement.
function scopeCandidates(state: FileState, ctx: ExtractionContext): SymbolCandidate<Node>[] {
  const { inInstanceScript } = state
  const componentCode = [...state.moduleScope.filter(inInstanceScript), ...state.unwalkedValues]
  return [
    makeModuleScopeCandidate(
      state.moduleScope.filter((statement) => !inInstanceScript(statement)),
      ctx,
    ),
    makeComponentScopeCandidate(
      componentCode.sort((a, b) => a.startIndex - b.startIndex),
      ctx,
    ),
  ].filter((candidate) => candidate !== null)
}

/** Whether a node starts in a component's instance script. */
function instanceScriptTest(component: ComponentReading | null): (node: Node) => boolean {
  if (component === null) return () => false
  const { scripts } = component
  return (node) => scriptHolding(scripts, node.startIndex)?.scope === "instance"
}

// The compiler makes a component its module's default export whatever its scripts hold, unless
// the module script exports one of its own.
function emptyComponentCandidate(
  root: Node,
  component: ComponentReading,
  symbols: readonly SymbolCandidate<Node>[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  const exported = symbols.some(
    (symbol) =>
      symbol.name === DEFAULT_EXPORT_QNAME || symbol.derivedBy.includes(EXPORT_DEFAULT_DERIVED_BY),
  )
  if (exported || component.anchor === null) return null
  const anchor = root.namedChildren.find((child) => child?.startIndex === component.anchor)
  return anchor?.type === "empty_statement" ? makeEmptyComponentCandidate(anchor, ctx) : null
}

function withReturnedValue(candidate: SymbolCandidate<Node>): SymbolCandidate<Node> {
  const returns = returnedValueOf(candidate)
  return returns === null ? candidate : { ...candidate, returns }
}

interface FileState {
  calls: CallExtractionState
  tests: TestScope
  /** The top-level statements that run code and declare nothing. */
  moduleScope: Node[]
  inInstanceScript: (node: Node) => boolean
  /**
   * The values of the instance script's top-level declarations that run code no Symbol of their
   * binding walks.
   */
  unwalkedValues: Node[]
}

function* visitStatement(
  node: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  out: CandidateSink,
  state: FileState,
): Descent {
  if (node.type === "export_statement") {
    const declarationNode = exportedDeclaration(node)
    if (declarationNode === null) return
    if (isExportAssignment(node)) {
      addAssignedValue(declarationNode, node, ctx, namespacePath, out)
      return
    }
    const wrapped = wrappedDefaultValue(node, declarationNode)
    if (wrapped !== null) {
      out.add(makeWrappedDefaultCandidate(wrapped, node, ctx))
      return
    }
    yield visitStatement(declarationNode, ctx, namespacePath, out, state)
    return
  }
  if (node.type === AMBIENT_DECLARATION_TYPE) {
    const declarationNode = ambientDeclaration(node)
    if (declarationNode === null) return
    yield visitStatement(declarationNode, ctx, namespacePath, ambientSink(out), state)
    return
  }
  switch (node.type) {
    case "function_declaration":
    case "generator_function_declaration":
    case "function_signature":
      out.add(makeFunctionCandidate(node, ctx, namespacePath))
      return
    case "function_expression":
    case "generator_function":
    case "arrow_function":
      if (isDefaultExport(node)) {
        out.add(makeFunctionCandidate(node, ctx, namespacePath))
      }
      return
    case "class_declaration":
    case "abstract_class_declaration":
      addClassAndMembers(node, ctx, namespacePath, out)
      return
    case "class":
      // Anonymous `export default class {}` uses tree-sitter's `class` node type.
      if (isDefaultExport(node)) {
        addClassAndMembers(node, ctx, namespacePath, out)
      }
      return
    case "interface_declaration":
      out.add(makeTypeDeclarationCandidate(node, ctx, namespacePath, INTERFACE_SHAPE))
      return
    case "type_alias_declaration":
      out.add(makeTypeDeclarationCandidate(node, ctx, namespacePath, TYPE_ALIAS_SHAPE))
      return
    case "enum_declaration":
      out.add(makeTypeDeclarationCandidate(node, ctx, namespacePath, ENUM_SHAPE))
      return
    case "internal_module":
    case "module":
    case "namespace_declaration":
      yield addNamespaceAndBody(node, ctx, namespacePath, out, state)
      return
    case "lexical_declaration":
    case "variable_declaration":
      for (const declarator of node.namedChildren) {
        if (declarator === null || declarator.type !== "variable_declarator") continue
        const candidates = makeVariableCandidates(declarator, node, ctx, namespacePath)
        for (const candidate of candidates) out.add(candidate)
        const value = declarator.childForFieldName("value")
        if (
          namespacePath.length === 0 &&
          value !== null &&
          state.inInstanceScript(value) &&
          candidates.every((candidate) => candidate.bodyNode === null) &&
          runsOnEvaluation(value)
        ) {
          state.unwalkedValues.push(value)
        }
      }
      return
    case "expression_statement": {
      const wrapped = wrappedDeclaration(node)
      if (wrapped !== null) {
        yield visitStatement(wrapped, ctx, namespacePath, out, state)
        return
      }
      if (namespacePath.length > 0) {
        if (runsCode(node)) state.moduleScope.push(node)
        return
      }
      const assignment = memberAssignmentOf(node)
      if (assignment !== null) {
        addAssignedMember(assignment, node, ctx, out)
        return
      }
      if (visitTestStatement(node, ctx, state.tests, out)) return
      const candidate = visitCallStatement(node, ctx, state.calls)
      if (candidate !== null) out.add(candidate)
      else if (runsCode(node)) state.moduleScope.push(node)
      return
    }
    default:
      if (isDefaultExport(node)) {
        const candidate =
          makeDefaultCallCandidate(node, ctx) ?? makeDefaultLiteralCandidate(node, ctx)
        if (candidate !== null) out.add(candidate)
        return
      }
      if (isControlStatement(node) && runsCode(node)) state.moduleScope.push(node)
      return
  }
}

const WRAPPED_DECLARATION_TYPES: ReadonlySet<string> = new Set(["internal_module"])

function exportedDeclaration(statement: Node): Node | null {
  return (
    statement.childForFieldName("declaration") ??
    statement.namedChildren.find(
      (c): c is Node => c !== null && c.type !== "comment" && c.type !== "decorator",
    ) ??
    null
  )
}

function wrappedDeclaration(statement: Node): Node | null {
  if (statement.namedChildCount !== 1) return null
  const only = statement.namedChild(0)
  if (only === null || !WRAPPED_DECLARATION_TYPES.has(only.type)) return null
  return only
}

function ambientDeclaration(node: Node): Node | null {
  const inner = firstNonCommentChild(node)
  if (inner === null || inner.type === "statement_block") return null
  return inner
}

const AMBIENT_DECLARATION = AMBIENT_DECLARATION_DERIVED_BY

function ambientSink(out: CandidateSink): CandidateSink {
  return {
    add(candidate) {
      if (candidate.derivedBy.includes(AMBIENT_DECLARATION)) {
        out.add(candidate)
        return
      }
      out.add({ ...candidate, derivedBy: [...candidate.derivedBy, AMBIENT_DECLARATION] })
    },
    list: () => out.list(),
  }
}

function makeFunctionCandidate(
  node: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
): SymbolCandidate<Node> {
  const { qname } = declaredOrDefaultQname(node, "function", ctx, namespacePath)
  return functionCandidate(node, qname, exportEvidence(node), readLeadingJsDoc(node), ctx)
}

function functionCandidate(
  node: Node,
  qname: string,
  evidence: readonly string[],
  jsDoc: string | null,
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "function",
    extKind: null,
    name: qname,
    visibility: exportVisibility(evidence),
    decorators: readDecorators(node),
    signature: buildSignature(node, jsDoc),
    source: makeSourceRange(functionExtentOf(node), ctx),
    derivedBy: [...evidence],
    bodyNode: functionBodyOf(node),
    fullNode: node,
  }
}

// A function or class expression's own name binds nothing in the module.
function wrappedDefaultValue(statement: Node, value: Node): Node | null {
  if (!isDefaultExportStatement(statement)) return null
  const unwrapped = unwrapValue(value)
  const arrow = arrowReadingOf(unwrapped)
  if (arrow !== null) return arrow
  if (unwrapped.id === value.id) return null
  return asFunctionValue(unwrapped) ?? asClassValue(unwrapped)
}

function makeWrappedDefaultCandidate(
  value: Node,
  statement: Node,
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  const qname = defaultExportQname()
  const evidence = statementExportEvidence(statement)
  return value.type === "class"
    ? makeClassCandidate(value, qname, evidence, ctx)
    : functionCandidate(value, qname, evidence, readLeadingJsDoc(statement), ctx)
}

// `export =` has no declaring form, so a function or class expression's own name is the only one the
// module gives its value.
function addAssignedValue(
  value: Node,
  statement: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  out: CandidateSink,
): void {
  const evidence = statementExportEvidence(statement)
  const named = (node: Node) => {
    const name = assignedValueName(node, statement)
    const qname = name === null ? defaultExportQname() : nestedQname([...namespacePath, name])
    return { name, qname }
  }
  const fn = asFunctionValue(value)
  if (fn !== null) {
    const { qname } = named(fn)
    out.add(functionCandidate(fn, qname, evidence, readLeadingJsDoc(statement), ctx))
    return
  }
  const cls = asClassValue(value)
  if (cls !== null) {
    addNamedClass(cls, named(cls), evidence, ctx, namespacePath, out)
    return
  }
  // A declaration the statement names gains the export; an import it names is its edge's re-export.
  if (unwrapValue(value).type === "identifier") return
  out.add(
    makeDefaultCallCandidate(value, ctx) ?? defaultConstCandidate(value, [statement], [], ctx),
  )
}

function addAssignedMember(
  assignment: MemberAssignment,
  statement: Node,
  ctx: ExtractionContext,
  out: CandidateSink,
): void {
  const { value, path, staticSideOf, kind, visibility, derivedBy } = assignment
  const sink = staticSideOf === null ? out : staticMemberSink(out, staticSideOf, ctx.file.path)
  const nameOf = (held: Node) =>
    path === null ? assignedValueName(held, statement) : nestedQname(path)
  const cls = asClassValue(value)
  if (cls !== null) {
    const name = nameOf(cls)
    const qname = name ?? defaultExportQname()
    sink.add({ ...makeClassCandidate(cls, qname, derivedBy, ctx), visibility })
    if (name === null) return
    for (const member of classMemberCandidates(cls, ctx, path ?? [name])) sink.add(member)
    return
  }
  const fn = asFunctionValue(value)
  if (fn === null) return
  const qname = nameOf(fn) ?? defaultExportQname()
  sink.add({
    ...functionCandidate(fn, qname, derivedBy, readLeadingJsDoc(statement), ctx),
    kind,
    visibility,
    source: makeSourceRange(statement, ctx),
  })
}

function makeDefaultCallCandidate(
  value: Node,
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  const statement = value.parent
  if (statement === null) return null
  // The statement holds the value so that the syntax string still describes it whole.
  const { bodies, evidence } = callBodies(value, statement)
  if (bodies.length === 0) return null
  return defaultConstCandidate(value, bodies, evidence, ctx)
}

// `<default>.fetch` is no qualified name, so an object's functions are walked with the statement; an
// array's are bodies of their own, as those of an array a binding holds are.
function makeDefaultLiteralCandidate(
  value: Node,
  ctx: ExtractionContext,
): SymbolCandidate<Node> | null {
  const statement = value.parent
  const literal = unwrapValue(value)
  if (statement === null || (literal.type !== "object" && literal.type !== "array")) return null
  const functions = literal.type === "array" ? elementBodies(literal) : []
  return defaultConstCandidate(value, [statement, ...functions], [], ctx)
}

function defaultConstCandidate(
  value: Node,
  bodies: readonly Node[],
  evidence: readonly string[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  const statement = value.parent ?? value
  const qname = defaultExportQname()
  const held = callOf(value)
  const valueCall = held === null ? null : makingCallOf(held)
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "const",
    extKind: null,
    name: qname,
    visibility: topLevelVisibility(value),
    decorators: [],
    signature: null,
    source: makeSourceRange(statement, ctx),
    derivedBy: [...evidence, ...exportEvidence(value)],
    ...layOutBodies(bodies, statement),
    ...givenMembersOf(value),
    ...(valueCall === null ? {} : { valueCall }),
  }
}

function declaredNamespaceName(node: Node, body: Node | null): string | null {
  if (body === null) return null
  const name = node.childForFieldName("name")
  if (name === null || name.isMissing || name.type === "string") return null
  return name.text.length > 0 ? name.text : null
}

function* addNamespaceAndBody(
  node: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  out: CandidateSink,
  state: FileState,
): Descent {
  const body = node.childForFieldName("body") ?? findChild(node, "statement_block")
  const declaredName = declaredNamespaceName(node, body)
  if (declaredName === null || body === null) return
  const [head, ...rest] = declaredName.split(".")
  if (head === undefined) return
  const path = [...namespacePath, head]
  const namespaceCandidate = () =>
    makeSignaturelessCandidate(
      node,
      ctx,
      nestedQname(path),
      "namespace",
      "namespace-declaration",
      null,
    )
  out.add(namespaceCandidate())
  const members = mergesWithClass(node, head)
    ? staticMemberSink(out, nestedQname(path), ctx.file.path)
    : out
  for (const segment of rest) {
    path.push(segment)
    members.add(namespaceCandidate())
  }
  const everyStatementUnderMember = rest.length > 0 || inAmbientContext(node)
  for (const stmt of body.namedChildren) {
    if (stmt === null) continue
    const underMember = everyStatementUnderMember || stmt.type === "export_statement"
    yield visitStatement(stmt, ctx, path, underMember ? members : out, state)
  }
}

function mergesWithClass(namespaceNode: Node, name: string): boolean {
  let statement = namespaceNode
  while (statement.parent !== null && !STATEMENT_LISTS.has(statement.parent.type)) {
    statement = statement.parent
  }
  const scope = statement.parent
  if (scope === null) return false
  return classNamesIn(scope).has(name)
}

// A top-level statement list is the whole file: reading it again for every namespace in it would
// make a file of many namespaces quadratic, so each list's class names are read once per tree.
const classNamesByScope = new WeakMap<Tree, Map<number, ReadonlySet<string>>>()

function classNamesIn(scope: Node): ReadonlySet<string> {
  let byScope = classNamesByScope.get(scope.tree)
  if (byScope === undefined) {
    byScope = new Map()
    classNamesByScope.set(scope.tree, byScope)
  }
  const known = byScope.get(scope.id)
  if (known !== undefined) return known
  const names = new Set<string>()
  for (const sibling of scope.namedChildren) {
    const declaration = sibling === null ? null : unwrappedDeclaration(sibling)
    if (declaration !== null) for (const name of classNamesDeclaredBy(declaration)) names.add(name)
  }
  byScope.set(scope.id, names)
  return names
}

function classNamesDeclaredBy(declaration: Node): string[] {
  if (CLASS_DECLARATION_TYPES.has(declaration.type)) {
    const declared = nameFieldText(declaration)
    return declared === null ? [] : [declared]
  }
  if (!BINDING_DECLARATION_TYPES.has(declaration.type)) return []
  const names: string[] = []
  for (const declarator of declaration.namedChildren) {
    if (declarator?.type !== "variable_declarator") continue
    const value = declarator.childForFieldName("value")
    const declared = declarator.childForFieldName("name")
    if (value === null || declared?.type !== "identifier" || asClassValue(value) === null) continue
    names.push(declared.text)
  }
  return names
}

export const STATEMENT_LISTS: ReadonlySet<string> = new Set(["program", "statement_block"])

const CLASS_DECLARATION_TYPES: ReadonlySet<string> = new Set([
  "class_declaration",
  "abstract_class_declaration",
])

const BINDING_DECLARATION_TYPES: ReadonlySet<string> = new Set([
  "lexical_declaration",
  "variable_declaration",
])

function unwrappedDeclaration(statement: Node): Node | null {
  let at: Node | null = statement
  for (;;) {
    if (at?.type === "export_statement") at = exportedDeclaration(at)
    else if (at?.type === AMBIENT_DECLARATION_TYPE) at = ambientDeclaration(at)
    else return at
  }
}

function staticMemberSink(out: CandidateSink, owner: string, file: string): CandidateSink {
  const instancePrefix = `${owner}.`
  return {
    add(candidate) {
      if (!candidate.name.startsWith(instancePrefix)) {
        out.add(candidate)
        return
      }
      const name = `${owner}::${candidate.name.slice(instancePrefix.length)}`
      out.add({ ...candidate, id: makeTsSymbolId(file, name), name })
    },
    list: () => out.list(),
  }
}
