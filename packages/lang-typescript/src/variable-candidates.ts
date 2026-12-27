import { unwrapValue } from "@aburi/core"
import { parentOf, Unread } from "@aburi/tree-sitter-support"
import {
  ACCESSOR_DERIVED_BY,
  type ExtractionContext,
  OBJECT_METHOD_DERIVED_BY,
  type SymbolCandidate,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  asClassValue,
  asFunctionValue,
  assignedValueOf,
  functionBodyOf,
  hasChildOfType,
  makeSourceRange,
  nameFieldText,
  objectLiteralOf,
} from "./ast-helpers"
import { callBodies, layOutBodies, writtenBody } from "./call-symbols"
import { makingCallOf } from "./callee"
import { classHeritageOf, classMemberCandidates } from "./class-candidates"
import { foldMemberGroup, groupMemberDeclaration, type MemberGroup } from "./declaration-merge"
import { refuseAnonymousId } from "./declared-name"
import { readDecorators } from "./decorators"
import {
  exportEvidence,
  exportVisibility,
  namesExportedApart,
  topLevelVisibility,
} from "./export-evidence"
import { givenMembersOf } from "./given-members"
import { readLeadingJsDoc } from "./leading-jsdoc"
import { assignedExportEvidence } from "./member-assignments"
import { localsLoadedInto } from "./module-loads"
import { objectEntryOf } from "./object-members"
import {
  collectPatternBindings,
  DESTRUCTURED_BINDING_DERIVED_BY,
  isBindingPattern,
} from "./pattern-bindings"
import { makeTsSymbolId, nestedQname } from "./qname"
import { heldCall, heldTypeOf, referenceOf } from "./receiver-type"
import { buildSignature } from "./signature"
import { holdsValue } from "./value-rules"

export function makeVariableCandidates(
  declarator: Node,
  statement: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
): SymbolCandidate<Node>[] {
  const imported = importedInto(declarator, statement)
  const nameNode = declarator.childForFieldName("name")
  if (nameNode !== null && isBindingPattern(nameNode)) {
    const refuse = (node: Node): never =>
      refuseAnonymousId(
        `Unmodelled node "${node.type}" inside a destructuring pattern at ${nameNode.startPosition.row + 1}; refusing to report bindings this walk may have missed`,
        node.type,
      )
    return collectPatternBindings(nameNode, refuse)
      .filter((binding) => !imported.has(binding.text))
      .map((binding) => makeDestructuredCandidate(binding, statement, ctx, namespacePath))
  }
  if (nameNode !== null && imported.has(nameNode.text)) return []
  return makeVariableCandidate(declarator, statement, ctx, namespacePath)
}

/**
 * The names a module takes from one it loads, which its import edges say as an `import` would. One
 * it exports, in front of the statement or apart from it, is a declaration of its own.
 */
function importedInto(declarator: Node, statement: Node): ReadonlySet<string> {
  const program = parentOf(statement)
  if (program?.type !== "program") return new Set()
  const loaded = [...localsLoadedInto(declarator)]
  if (loaded.length === 0) return new Set()
  const exported = namesExportedApart(program)
  return new Set(loaded.filter((name) => !exported.has(name)))
}

function makeVariableCandidate(
  declarator: Node,
  statement: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
): SymbolCandidate<Node>[] {
  const name = nameFieldText(declarator)
  if (name === null) return []
  const written = declarator.childForFieldName("value")
  const assigned = written === null ? null : assignedValueOf(written)
  const initializer = assigned?.value ?? null
  const exported = [
    ...assignedExportEvidence(assigned?.targets ?? []),
    ...exportEvidence(statement),
  ]
  const visibility = exportVisibility(exported)
  const value = initializer === null ? null : asFunctionValue(initializer)
  const qname = nestedQname([...namespacePath, name])
  const id = makeTsSymbolId(ctx.file.path, qname)
  if (value !== null) {
    return [
      {
        id,
        kind: "function",
        extKind: null,
        name: qname,
        visibility,
        decorators: [],
        signature: buildSignature(value, readLeadingJsDoc(statement)),
        source: makeSourceRange(statement, ctx),
        derivedBy: ["variable-assigned-function", ...exported],
        bodyNode: functionBodyOf(value),
        fullNode: value,
      },
    ]
  }
  const classNode = initializer === null ? null : asClassValue(initializer)
  if (classNode !== null) {
    return [
      {
        id,
        kind: "class",
        extKind: null,
        name: qname,
        visibility,
        decorators: readDecorators(classNode),
        signature: null,
        source: makeSourceRange(statement, ctx),
        derivedBy: ["variable-assigned-class", ...exported],
        bodyNode: classNode.childForFieldName("body"),
        fullNode: classNode,
        ...classHeritageOf(classNode),
      },
      ...classMemberCandidates(classNode, ctx, [...namespacePath, name]),
    ]
  }
  // A namespace binds names of its own, which the module reads as none.
  const given = initializer === null || namespacePath.length > 0 ? {} : givenMembersOf(initializer)
  const object = initializer === null ? null : objectLiteralOf(initializer)
  if (object !== null) {
    return [
      {
        id,
        kind: "const",
        extKind: null,
        name: qname,
        visibility,
        decorators: [],
        signature: null,
        source: makeSourceRange(statement, ctx),
        derivedBy: ["object-literal-initializer", ...exported],
        bodyNode: object,
        fullNode: statement,
        ...given,
      },
      ...objectMemberCandidates(object, ctx, [...namespacePath, name]),
    ]
  }
  const { bodies, evidence } =
    initializer === null
      ? { bodies: [], evidence: [] }
      : (arrayBodies(initializer) ?? callBodies(initializer, initializer))
  const valueType = heldTypeOf(declarator)
  const heldCallNode = heldCall(declarator)
  const valueCall = heldCallNode === null ? null : makingCallOf(heldCallNode)
  const reference = referenceOf(declarator)
  return [
    {
      id,
      kind: "const",
      extKind: null,
      name: qname,
      visibility,
      decorators: [],
      signature: null,
      source: makeSourceRange(statement, ctx),
      derivedBy: [...evidence, ...exported],
      ...layOutBodies(bodies, statement),
      ...given,
      ...(valueType === null ? {} : { valueType }),
      ...(valueCall === null ? {} : { valueCall }),
      ...(reference === null ? {} : { returns: { reference } }),
    },
  ]
}

/**
 * An array literal's bodies: the array, evaluated where it is written, and each function written as
 * one of its elements, which is a body of its own as a function handed to a call is. An array of
 * data alone has none, its value being what the binding declares.
 */
function arrayBodies(initializer: Node): { bodies: Node[]; evidence: string[] } | null {
  const array = unwrapValue(initializer)
  if (array.type !== "array" || holdsValue(array)) return null
  return { bodies: [array, ...elementBodies(array)], evidence: [] }
}

/** The body of each function written as an element of `array`. */
export function elementBodies(array: Node): Node[] {
  return array.namedChildren.flatMap((element) => {
    const fn = element === null ? null : asFunctionValue(element)
    const body = fn === null ? null : writtenBody(fn)
    return body === null ? [] : [body]
  })
}

function objectMemberCandidates(
  object: Node,
  ctx: ExtractionContext,
  ownerChain: readonly string[],
): SymbolCandidate<Node>[] {
  const byName = new Map<string, MemberGroup>()
  const entriesOf = (held: Node, chain: readonly string[]): OwnedEntry[] =>
    held.namedChildren.map((entry) => ({ entry, chain }))
  const unread = new Unread(entriesOf(object, ownerChain))
  for (const { entry, chain } of unread) {
    const read = objectEntryOf(entry)
    if (read === null) continue
    if (read.object !== null) {
      unread.add(entriesOf(read.object, [...chain, read.segment]))
      continue
    }
    const candidate = makeObjectMemberCandidate(entry, read.fn, read.segment, ctx, chain)
    groupMemberDeclaration(byName, candidate, hasChildOfType(entry, "get"))
  }
  return [...byName.values()]
    .map(foldMemberGroup)
    .filter((candidate): candidate is SymbolCandidate<Node> => candidate !== null)
}

interface OwnedEntry {
  readonly entry: Node
  /** The names of the objects the entry is written in, outermost first. */
  readonly chain: readonly string[]
}

function makeObjectMemberCandidate(
  entry: Node,
  fn: Node,
  segment: string,
  ctx: ExtractionContext,
  ownerChain: readonly string[],
): SymbolCandidate<Node> {
  const qname = nestedQname([...ownerChain, segment])
  const derivedBy: string[] = [OBJECT_METHOD_DERIVED_BY]
  if (entry.type === "pair") derivedBy.push("property-assigned-function")
  if (hasChildOfType(entry, "get") || hasChildOfType(entry, "set")) {
    derivedBy.push(ACCESSOR_DERIVED_BY)
  }
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "method",
    extKind: null,
    name: qname,
    visibility: "public",
    decorators: [],
    signature: buildSignature(fn, readLeadingJsDoc(entry)),
    source: makeSourceRange(entry, ctx),
    derivedBy,
    bodyNode: functionBodyOf(fn),
    fullNode: fn,
  }
}

function makeDestructuredCandidate(
  binding: Node,
  statement: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
): SymbolCandidate<Node> {
  const qname = nestedQname([...namespacePath, binding.text])
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "const",
    extKind: null,
    name: qname,
    visibility: topLevelVisibility(statement),
    decorators: [],
    signature: null,
    source: makeSourceRange(statement, ctx),
    derivedBy: [DESTRUCTURED_BINDING_DERIVED_BY, ...exportEvidence(statement)],
    bodyNode: null,
    fullNode: statement,
  }
}
