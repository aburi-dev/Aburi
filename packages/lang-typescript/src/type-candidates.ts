import type { ExtractionContext, SymbolCandidate, SymbolKind } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { findChild, makeSourceRange } from "./ast-helpers"
import { requireDeclarationName } from "./declared-name"
import { exportEvidence, topLevelVisibility } from "./export-evidence"
import { makeTsSymbolId, nestedQname } from "./qname"
import { interfacesOf } from "./receiver-type"

interface TypeDeclarationShape {
  kind: SymbolKind
  refusalName: string
  derivedByToken: string
  bodyOf: (node: Node) => Node | null
  /** The interfaces the declaration says each of its values is. */
  interfacesOf?: (node: Node) => string[]
}

export const INTERFACE_SHAPE: TypeDeclarationShape = {
  kind: "interface",
  refusalName: "interface",
  derivedByToken: "interface-declaration",
  bodyOf: (node) => findChild(node, "object_type") ?? findChild(node, "interface_body"),
  interfacesOf,
}

export const TYPE_ALIAS_SHAPE: TypeDeclarationShape = {
  kind: "type",
  refusalName: "type alias",
  derivedByToken: "type-alias",
  bodyOf: () => null,
}

export const ENUM_SHAPE: TypeDeclarationShape = {
  kind: "enum",
  refusalName: "enum",
  derivedByToken: "enum-declaration",
  bodyOf: () => null,
}

export function makeTypeDeclarationCandidate(
  node: Node,
  ctx: ExtractionContext,
  namespacePath: readonly string[],
  shape: TypeDeclarationShape,
): SymbolCandidate<Node> {
  const name = requireDeclarationName(node, shape.refusalName, ctx.file.path)
  const qname = nestedQname([...namespacePath, name])
  const candidate = makeSignaturelessCandidate(
    node,
    ctx,
    qname,
    shape.kind,
    shape.derivedByToken,
    shape.bodyOf(node),
  )
  const interfaces = shape.interfacesOf?.(node) ?? []
  return interfaces.length === 0 ? candidate : { ...candidate, interfaces }
}

export function makeSignaturelessCandidate(
  node: Node,
  ctx: ExtractionContext,
  qname: string,
  kind: SymbolKind,
  derivedByToken: string,
  bodyNode: Node | null,
): SymbolCandidate<Node> {
  return {
    id: makeTsSymbolId(ctx.file.path, qname),
    kind,
    extKind: null,
    name: qname,
    visibility: topLevelVisibility(node),
    decorators: [],
    signature: null,
    source: makeSourceRange(node, ctx),
    derivedBy: [derivedByToken, ...exportEvidence(node)],
    bodyNode,
    fullNode: node,
  }
}
