import {
  compareStrings,
  fencedBlock,
  inlineCode,
  projectSymbolExplain,
} from "@aburi/markdown-projection"
import {
  changesApiOrRoutes,
  type Symbol as IRSymbol,
  type SymbolKind as IRSymbolKind,
  logicChangedOnlyByRenames,
  type SymbolChange,
} from "@aburi/types"
import {
  type CallHierarchyIncomingCall,
  type CallHierarchyItem,
  type CallHierarchyOutgoingCall,
  type CodeLens,
  type Diagnostic,
  DiagnosticSeverity,
  type Hover,
  MarkupKind,
  type Range,
  SymbolKind,
} from "vscode-languageserver-protocol"
import { explainContextOf } from "../commands/explain"
import type { ServedChange, ServedDocument, SourcePosition } from "./document"
import type { WorkspacePaths } from "./paths"

/** The Slice members a hover names before it counts the rest. */
export const SLICE_MEMBERS_SHOWN = 10

/** The explanation `aburi explain <id>` prints, then what changed since the base and the Slice it is in. */
export function hoverAt(document: ServedDocument, file: string, at: SourcePosition): Hover | null {
  const symbol = document.symbolAt(file, at)
  if (symbol === null) return null
  const sections = [
    projectSymbolExplain(symbol, explainContextOf(document.ir, null)).trimEnd(),
    ...sinceBase(document, symbol),
  ]
  return {
    contents: { kind: MarkupKind.Markdown, value: `${sections.join("\n\n---\n\n")}\n` },
    range: rangeOfSymbol(symbol),
  }
}

function sinceBase(document: ServedDocument, symbol: IRSymbol): string[] {
  const served = document.changeOf(symbol.id)
  if (served === undefined || document.diff === null) return []
  const lines = [`## Since ${document.diff.base.ref}`, "", served.projection.summary]
  if (served.projection.lines.length > 0) {
    lines.push("", fencedBlock(served.projection.lines.join("\n"), "", "diff"))
  }
  const slice = document.sliceOf(symbol.id)
  if (slice !== undefined) {
    const others = slice.members.filter((member) => member !== symbol.id)
    const named = others
      .slice(0, SLICE_MEMBERS_SHOWN)
      .map((member) => inlineCode(document.byId(member)?.name ?? member))
    const rest = others.length - named.length
    const title = document.sliceTitle(slice.id)
    const size = `${slice.members.length} symbols`
    lines.push(
      "",
      others.length === 0
        ? "**Slice**: this Symbol alone"
        : `**Slice** ${title === undefined ? `of ${size}` : `${title} (${size})`}, with ${named.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`,
    )
  }
  return [lines.join("\n")]
}

/** A lens over each kept Symbol of `file` that reaches an effect, naming the effects. */
export function codeLensesIn(document: ServedDocument, file: string): CodeLens[] {
  return document.symbolsIn(file).flatMap((symbol) => {
    if (symbol.dropped || symbol.effects.length === 0) return []
    const effects = [...new Set(symbol.effects.map((effect) => effect.id))].sort(compareStrings)
    // An empty command id: the lens is read, not clicked.
    return [
      {
        range: rangeOfLine(symbol.source.startLine),
        command: { title: `effects: ${effects.join(", ")}`, command: "" },
      },
    ]
  })
}

/** Payload a call hierarchy item carries back to the server: the Symbol it stands for. */
interface ItemData {
  readonly id: string
}

export function callHierarchyItem(paths: WorkspacePaths, symbol: IRSymbol): CallHierarchyItem {
  const data: ItemData = { id: symbol.id }
  return {
    name: symbol.name,
    kind: SYMBOL_KINDS[symbol.kind],
    detail: symbol.extKind ?? symbol.kind,
    uri: paths.uriOf(symbol.source.file),
    range: rangeOfSymbol(symbol),
    selectionRange: rangeOfLine(symbol.source.startLine),
    data,
  }
}

export function prepareCallHierarchy(
  paths: WorkspacePaths,
  document: ServedDocument,
  file: string,
  at: SourcePosition,
): CallHierarchyItem[] | null {
  const symbol = document.symbolAt(file, at)
  return symbol === null ? null : [callHierarchyItem(paths, symbol)]
}

/** The Symbol an item from an earlier answer stands for, when the document still holds it. */
export function symbolOfItem(document: ServedDocument, item: CallHierarchyItem): IRSymbol | null {
  const data: unknown = item.data
  if (typeof data !== "object" || data === null || !("id" in data)) return null
  const { id } = data
  return typeof id === "string" ? (document.byId(id) ?? null) : null
}

export function incomingCalls(
  paths: WorkspacePaths,
  document: ServedDocument,
  symbol: IRSymbol,
): CallHierarchyIncomingCall[] {
  return document.callersOf(symbol.id).map(({ symbol: caller, lines }) => ({
    from: callHierarchyItem(paths, caller),
    fromRanges: lines.map(rangeOfLine),
  }))
}

export function outgoingCalls(
  paths: WorkspacePaths,
  document: ServedDocument,
  symbol: IRSymbol,
): CallHierarchyOutgoingCall[] {
  return document.calleesOf(symbol).map(({ symbol: callee, lines }) => ({
    to: callHierarchyItem(paths, callee),
    fromRanges: lines.map(rangeOfLine),
  }))
}

/** Diagnostics by workspace-relative file: one at each Symbol the change since the base did more than reformat. */
export function diagnosticsOf(document: ServedDocument): Map<string, Diagnostic[]> {
  const byFile = new Map<string, Diagnostic[]>()
  for (const served of document.changes()) {
    if (!isWorthSaying(served.change)) continue
    const { symbol } = served
    const diagnostic: Diagnostic = {
      range: rangeOfLine(symbol.source.startLine),
      severity: DiagnosticSeverity.Information,
      source: "aburi",
      code: served.change.status,
      message: messageOf(symbol, served),
    }
    const inFile = byFile.get(symbol.source.file)
    if (inFile === undefined) byFile.set(symbol.source.file, [diagnostic])
    else inFile.push(diagnostic)
  }
  for (const diagnostics of byFile.values()) {
    diagnostics.sort((a, b) => a.range.start.line - b.range.start.line)
  }
  return byFile
}

function messageOf(symbol: IRSymbol, served: ServedChange): string {
  const head = `${symbol.name}: ${served.projection.summary}`
  return served.projection.lines.length === 0
    ? head
    : `${head}\n${served.projection.lines.join("\n")}`
}

/** A move within a Component, a reformat and a rename of locals change nothing a reviewer reads. */
function isWorthSaying(change: SymbolChange): boolean {
  switch (change.status) {
    case "added":
    case "dropped-toggled":
    case "unknown":
      return true
    case "moved":
      return change.componentChanged === true
    case "removed":
      return false
    case "changed":
    case "moved+changed": {
      const { delta } = change
      return (
        changesApiOrRoutes(delta) ||
        (delta.logicChanged && !logicChangedOnlyByRenames(delta)) ||
        delta.shapeChanged === true ||
        delta.componentChanged ||
        delta.visibilityChanged ||
        delta.confidenceChanged === true
      )
    }
  }
}

/** LSP counts lines from 0 and the IR from 1; a range ends at the start of the line after. */
export function rangeOfLine(line: number): Range {
  return { start: { line: line - 1, character: 0 }, end: { line, character: 0 } }
}

function rangeOfSymbol(symbol: IRSymbol): Range {
  return {
    start: { line: symbol.source.startLine - 1, character: 0 },
    end: { line: symbol.source.endLine, character: 0 },
  }
}

const SYMBOL_KINDS: Readonly<Record<IRSymbolKind, SymbolKind>> = {
  function: SymbolKind.Function,
  method: SymbolKind.Method,
  class: SymbolKind.Class,
  interface: SymbolKind.Interface,
  type: SymbolKind.Interface,
  const: SymbolKind.Constant,
  module: SymbolKind.Module,
  namespace: SymbolKind.Namespace,
  variable: SymbolKind.Variable,
  enum: SymbolKind.Enum,
  constructor: SymbolKind.Constructor,
  call: SymbolKind.Function,
}
