import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  ACCESSOR_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type ExtractionContext,
  FIELD_ASSIGNED_FUNCTION_DERIVED_BY,
  type SymbolCandidate,
  type SymbolKind,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { functionBodyOf, hasChildOfType, makeSourceRange } from "./ast-helpers"
import { layOutBodies } from "./call-symbols"
import {
  declaredFields,
  functionValuedField,
  type HeldFunction,
  instanceMemberNames,
  isConstructorMember,
  memberSymbolSegment,
  staticMemberNames,
} from "./class-members"
import {
  type CandidateSink,
  foldMemberGroup,
  groupMemberDeclaration,
  type MemberGroup,
} from "./declaration-merge"
import { declaredOrDefaultQname } from "./declared-name"
import { readDecorators } from "./decorators"
import { exportEvidence, exportVisibility, memberVisibility } from "./export-evidence"
import { readLeadingJsDoc } from "./leading-jsdoc"
import { classMemberQname, makeTsSymbolId } from "./qname"
import { interfacesOf, superclassOf } from "./receiver-type"
import { buildSignature } from "./signature"

export function addClassAndMembers(
  node: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  out: CandidateSink,
): void {
  const { name, qname } = declaredOrDefaultQname(node, "class", ctx, namespacePath)
  addNamedClass(node, { name, qname }, exportEvidence(node), ctx, namespacePath, out)
}

/** A class under the name it is given, and its members when that name is its own. */
export function addNamedClass(
  node: Node,
  named: { readonly name: string | null; readonly qname: string },
  evidence: readonly string[],
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  out: CandidateSink,
): void {
  out.add(makeClassCandidate(node, named.qname, evidence, ctx))
  if (named.name === null) return
  for (const member of classMemberCandidates(node, ctx, [...namespacePath, named.name])) {
    out.add(member)
  }
}

export function makeClassCandidate(
  node: Node,
  qname: string,
  evidence: readonly string[],
  ctx: ExtractionContext,
): SymbolCandidate<Node> {
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "class",
    extKind: null,
    name: qname,
    visibility: exportVisibility(evidence),
    decorators: readDecorators(node),
    signature: null,
    source: makeSourceRange(node, ctx),
    derivedBy: [...evidence],
    bodyNode: node.childForFieldName("body"),
    fullNode: node,
    ...classHeritageOf(node),
  }
}

/**
 * What a class extends and implements, what of its own hides what it inherits, and the data
 * members it declares.
 */
export function classHeritageOf(
  classNode: Node,
): Pick<
  SymbolCandidate<Node>,
  "superclass" | "instanceMembers" | "staticMembers" | "interfaces" | "fields"
> {
  const superclass = superclassOf(classNode)
  const interfaces = interfacesOf(classNode)
  const fields = declaredFields(classNode)
  const statics = staticMemberNames(classNode)
  return {
    ...(superclass === null ? {} : { superclass, instanceMembers: instanceMemberNames(classNode) }),
    ...(statics.length === 0 ? {} : { staticMembers: statics }),
    ...(interfaces.length === 0 ? {} : { interfaces }),
    ...(fields.length === 0 ? {} : { fields }),
  }
}

export function classMemberCandidates(
  classNode: Node,
  ctx: ExtractionContext,
  ownerChain: readonly string[],
): SymbolCandidate<Node>[] {
  const body = classNode.childForFieldName("body")
  if (body === null) return []
  const byName = new Map<string, MemberGroup>()
  for (const member of body.namedChildren) {
    if (member === null) continue
    const segment = memberSymbolSegment(classNode, member)
    if (segment === null) continue
    const held = functionValuedField(member)
    const candidate =
      held === null
        ? makeMethodCandidate(member, segment, ctx, ownerChain)
        : makeFieldFunctionCandidate(member, held, segment, ctx, ownerChain)
    groupMemberDeclaration(byName, candidate, hasChildOfType(member, "get"))
  }
  return [...byName.values()]
    .map(foldMemberGroup)
    .filter((candidate): candidate is SymbolCandidate<Node> => candidate !== null)
}

const ABSTRACT_DECLARATION = ABSTRACT_DECLARATION_DERIVED_BY

function makeMethodCandidate(
  node: Node,
  segment: string,
  ctx: ExtractionContext,
  ownerChain: readonly string[],
): SymbolCandidate<Node> {
  const kind: SymbolKind = isConstructorMember(node) ? "constructor" : "method"
  const isStatic = hasChildOfType(node, "static")
  const qname =
    kind === "constructor"
      ? classMemberQname(ownerChain, "constructor", "instance")
      : classMemberQname(ownerChain, segment, isStatic ? "static" : "instance")
  const derivedBy: string[] = [isStatic ? "static-method" : "class-method"]
  if (kind === "constructor") derivedBy.push("constructor-declaration")
  if (node.type === "abstract_method_signature") derivedBy.push(ABSTRACT_DECLARATION)
  if (hasChildOfType(node, "get") || hasChildOfType(node, "set")) {
    derivedBy.push(ACCESSOR_DERIVED_BY)
  }
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind,
    extKind: null,
    name: qname,
    visibility: memberVisibility(node),
    decorators: readDecorators(node),
    signature: buildSignature(node, readLeadingJsDoc(node)),
    source: makeSourceRange(node, ctx),
    derivedBy,
    bodyNode: node.childForFieldName("body"),
    fullNode: node,
  }
}

function makeFieldFunctionCandidate(
  field: Node,
  held: HeldFunction,
  segment: string,
  ctx: ExtractionContext,
  ownerChain: readonly string[],
): SymbolCandidate<Node> {
  const isStatic = hasChildOfType(field, "static")
  const qname = classMemberQname(ownerChain, segment, isStatic ? "static" : "instance")
  const spelling =
    held.kind === "function"
      ? FIELD_ASSIGNED_FUNCTION_DERIVED_BY
      : CALL_ARGUMENT_FUNCTION_DERIVED_BY
  const derivedBy = [isStatic ? "static-method" : "class-method", spelling]
  if (hasChildOfType(field, "accessor")) derivedBy.push(ACCESSOR_DERIVED_BY)
  const member: Omit<SymbolCandidate<Node>, "signature" | "bodyNode" | "fullNode"> = {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind: "method",
    extKind: null,
    name: qname,
    visibility: memberVisibility(field),
    decorators: readDecorators(field),
    source: makeSourceRange(field, ctx),
    derivedBy,
  }
  if (held.kind === "function") {
    return {
      ...member,
      signature: buildSignature(held.fn, readLeadingJsDoc(field)),
      bodyNode: functionBodyOf(held.fn),
      fullNode: held.fn,
    }
  }
  return { ...member, signature: null, ...layOutBodies(held.bodies, field) }
}
