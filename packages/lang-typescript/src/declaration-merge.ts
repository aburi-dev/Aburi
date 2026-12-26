import { compareBy } from "@aburi/core"
import type { MergedDeclaration, Signature, SymbolCandidate, SymbolKind } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { hasChildOfType, inAmbientContext } from "./ast-helpers"

export interface CandidateSink {
  add(candidate: SymbolCandidate<Node>): void
  list(): SymbolCandidate<Node>[]
}

type DeclarationGroup = [SymbolCandidate<Node>, ...SymbolCandidate<Node>[]]

// Grouped by the name as it is written: an id is in NFC, and two names that differ in composition
// alone are two bindings, which the scan is left to find claiming one id.
export function makeCandidateSink(): CandidateSink {
  const byName = new Map<string, DeclarationGroup>()
  return {
    add(candidate) {
      const group = byName.get(candidate.name)
      if (group === undefined) byName.set(candidate.name, [candidate])
      else group.push(candidate)
    },
    list() {
      const symbols: SymbolCandidate<Node>[] = []
      for (const group of byName.values()) {
        const lead = leadOf(group)
        if (lead !== null) symbols.push(foldDeclarations(group, lead))
      }
      return symbols.sort(compareBy((candidate) => candidate.id))
    },
  }
}

// What exists at run time leads what only adds to it or describes it; the first written breaks a tie.
function leadOf(group: readonly SymbolCandidate<Node>[]): SymbolCandidate<Node> | null {
  let lead: SymbolCandidate<Node> | null = null
  let leadRank = Number.POSITIVE_INFINITY
  for (const declaration of group) {
    if (isOverloadSignature(declaration.fullNode)) continue
    const rank = LEAD_RANKS[declaration.kind]
    if (rank < leadRank) {
      lead = declaration
      leadRank = rank
    }
  }
  return lead
}

const LEAD_RANKS: Readonly<Record<SymbolKind, number>> = {
  class: 0,
  function: 1,
  method: 1,
  constructor: 1,
  const: 1,
  variable: 1,
  enum: 1,
  module: 1,
  call: 1,
  namespace: 2,
  interface: 3,
  type: 3,
}

function isOverloadSignature(node: Node): boolean {
  return (
    (node.type === "function_signature" || node.type === "method_signature") &&
    !inAmbientContext(node)
  )
}

const MERGED_DECLARATION = "declaration-merged"

function foldDeclarations(
  declarations: readonly SymbolCandidate<Node>[],
  lead: SymbolCandidate<Node>,
): SymbolCandidate<Node> {
  if (declarations.length < 2) return lead
  const decorators: SymbolCandidate<Node>["decorators"] = []
  const derivedBy: string[] = []
  const merged: MergedDeclaration<Node>[] = [...(lead.mergedDeclarations ?? [])]
  for (const declaration of declarations) {
    decorators.push(...declaration.decorators)
    for (const token of declaration.derivedBy) {
      if (!derivedBy.includes(token)) derivedBy.push(token)
    }
    if (declaration === lead) continue
    merged.push({ bodyNode: declaration.bodyNode, fullNode: declaration.fullNode })
    merged.push(...(declaration.mergedDeclarations ?? []))
  }
  if (!derivedBy.includes(MERGED_DECLARATION)) derivedBy.push(MERGED_DECLARATION)
  const interfaces = [
    ...new Set(declarations.flatMap((declaration) => declaration.interfaces ?? [])),
  ]
  return {
    ...lead,
    signature: withOverloads(lead, declarations),
    decorators,
    derivedBy,
    mergedDeclarations: merged,
    ...(interfaces.length === 0 ? {} : { interfaces }),
  }
}

const SIGNATURES: ReadonlySet<string> = new Set([
  "abstract_method_signature",
  "function_signature",
  "method_signature",
])

function withOverloads(
  lead: SymbolCandidate<Node>,
  declarations: readonly SymbolCandidate<Node>[],
): Signature | null {
  if (lead.signature === null) return null
  // A class's member folded with its class's others is folded again with what else has its id.
  const overloads = declarations.flatMap(({ fullNode, signature }) => {
    if (signature === null) return []
    const { overloads: folded = [], ...own } = signature
    const isOverload =
      fullNode !== lead.fullNode && SIGNATURES.has(fullNode.type) && !isAccessor(fullNode)
    return isOverload ? [...folded, own] : folded
  })
  return overloads.length === 0 ? lead.signature : { ...lead.signature, overloads }
}

function isAccessor(signature: Node): boolean {
  return hasChildOfType(signature, "get") || hasChildOfType(signature, "set")
}

interface MemberDeclaration {
  candidate: SymbolCandidate<Node>
  isGetter: boolean
}

export type MemberGroup = [MemberDeclaration, ...MemberDeclaration[]]

export function groupMemberDeclaration(
  byName: Map<string, MemberGroup>,
  candidate: SymbolCandidate<Node>,
  isGetter: boolean,
): void {
  const group = byName.get(candidate.name)
  if (group === undefined) byName.set(candidate.name, [{ candidate, isGetter }])
  else group.push({ candidate, isGetter })
}

export function foldMemberGroup(group: MemberGroup): SymbolCandidate<Node> | null {
  const leads = group.filter((member) => !isOverloadSignature(member.candidate.fullNode))
  const lead = leads.find((member) => member.isGetter) ?? leads[0]
  const declarations = group.map((member) => member.candidate)
  return lead === undefined ? null : foldDeclarations(declarations, lead.candidate)
}
