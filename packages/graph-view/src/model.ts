/**
 * The documents the projection writes and the viewer reads. Each is the argument of one call to
 * the global the viewer defines (`GRAPH_GLOBAL`), in a script file of its own, because a page
 * opened from disk may load a script beside it but may not fetch one.
 */

import type { SymbolChangeStatus } from "@aburi/types"

/** The global through which a data file hands its document to the viewer. */
export const GRAPH_GLOBAL = "aburiGraph"

/** What every document of a view carries. */
interface GraphDocumentBase {
  /**
   * Names the run that wrote the view, the same in each of its documents: a page left open while
   * a later run replaced the view tells the later run's documents from its own.
   */
  readonly run: string
}

export interface GraphWorkspace extends GraphDocumentBase {
  readonly kind: "workspace"
  /** What the view is of: `aburi scan`, or the two revisions of an `aburi diff`. */
  readonly title: string
  /** The tool and version that wrote the IR, as `aburi 0.10.0`. */
  readonly generator: string
  /** When the view was written, as an ISO 8601 time; null where its writer names none. */
  readonly writtenAt: string | null
  readonly languages: readonly string[]
  /** How many files the scan gave up on, which hold no Symbol of the view. */
  readonly skippedFiles: number
  /** Every file a Symbol is declared in, sorted; a Symbol names its file by its index here. */
  readonly files: readonly string[]
  /** The chunk holding each file's Symbols, by the file's index. */
  readonly fileChunks: readonly number[]
  readonly chunkCount: number
  readonly components: readonly GraphComponent[]
  /** The Component graph: one edge for each ordered pair of Components a dependency joins. */
  readonly edges: readonly GraphEdge[]
  /** The Symbols no Component holds: a Component's numbers without one. */
  readonly unassigned: GraphComponentSymbols | null
  readonly changes: GraphChanges | null
}

/** How many Symbols a set holds, the chunks holding them, and the effects they perform themselves. */
export interface GraphComponentSymbols {
  /** Every Symbol of the set, dropped ones included: as many as its view lists. */
  readonly symbols: number
  readonly chunks: readonly number[]
  /** Each effect id the Symbols that are not dropped perform themselves, with how many do, most first. */
  readonly effects: readonly (readonly [effectId: string, count: number])[]
  /** How many of `symbols` changed since the base; 0 without a comparison. */
  readonly changed: number
}

export interface GraphComponent extends GraphComponentSymbols {
  readonly id: string
  readonly name: string
  readonly roots: readonly string[]
  readonly languages: readonly string[]
  readonly frameworks: readonly string[]
}

export interface GraphEdge {
  /** Index of the Component that depends on `to`. */
  readonly from: number
  readonly to: number
  /**
   * How the dependencies between the two run, sorted: each kind the IR records between them
   * (`import`, …), and `call` where a Symbol of one calls a Symbol of the other.
   */
  readonly via: readonly string[]
  /**
   * The effects the dependencies carry, sorted: each the IR records on one, and each a Symbol of
   * `from` reaches through a callee of `to`.
   */
  readonly effects: readonly string[]
}

/** What an `aburi diff` found, for the Symbols the head no longer holds and the Slices. */
export interface GraphChanges {
  readonly base: string
  readonly head: string
  readonly counts: GraphChangeCounts
  readonly slices: readonly GraphSlice[]
  /**
   * The Symbols the base holds and the head holds none of, which no chunk holds: those it removed,
   * and those `unknown` because the head's scan did not read their file.
   */
  readonly absent: readonly GraphAbsent[]
  /** How many files one side's scan did not read, whose Symbols the diff compared none of. */
  readonly notCompared: number
  /** How many files that differ between the revisions a parse error kept a side from reading whole. */
  readonly partlyRead: number
}

export interface GraphChangeCounts {
  readonly added: number
  readonly removed: number
  readonly changed: number
  readonly moved: number
  readonly movedChanged: number
  readonly droppedToggled: number
  readonly unknown: number
}

export interface GraphSlice {
  readonly id: string
  /** Member Symbol ids, the anchor first, as the diff orders them. */
  readonly members: readonly string[]
}

export interface GraphAbsent {
  readonly id: string
  readonly name: string
  readonly kind: string
  /** The file the base declared it in. */
  readonly file: string
  readonly line: number
  readonly change: GraphChange
}

/** What a diff says of one Symbol, as the report's entry for it says it. */
export interface GraphChange {
  readonly status: SymbolChangeStatus
  readonly summary: string
  /** The entry's `diff` block, a line each; empty when the report gives it none. */
  readonly lines: readonly string[]
  /** Where the base declared a Symbol that moved; null for any other change. */
  readonly movedFrom: GraphPlace | null
}

export interface GraphPlace {
  readonly file: string
  readonly line: number
}

export interface GraphChunk extends GraphDocumentBase {
  readonly kind: "chunk"
  readonly index: number
  readonly symbols: readonly GraphSymbol[]
}

export interface GraphSymbol {
  readonly id: string
  readonly name: string
  readonly kind: string
  readonly extKind: string | null
  /** Index of the Component that holds it; null for none. */
  readonly component: number | null
  /** Index of its file in the workspace's `files`. */
  readonly file: number
  readonly startLine: number
  readonly endLine: number
  readonly visibility: string
  readonly dropped: boolean
  /** Why it is dropped: judged decoration, kept so the view can say what was left out. */
  readonly dropReason: string | null
  /** The decorators that make it a boundary, as written: a route, a handler, a job. */
  readonly boundaries: readonly string[]
  readonly effects: readonly GraphEffect[]
  readonly calls: readonly GraphCall[]
  /** The Symbols whose calls resolve to it, each once, with the lines they call it from. */
  readonly callers: readonly GraphCaller[]
  readonly change: GraphChange | null
  /** The Slice the diff placed it in. */
  readonly slice: string | null
}

export interface GraphEffect {
  readonly id: string
  readonly target: string
  /** Where the Symbol performs it; null for an effect it reaches through a callee. */
  readonly line: number | null
  /** The callees it reaches the effect through; empty where it performs it itself. */
  readonly via: readonly string[]
  readonly confidence: string
}

export interface GraphCall {
  /** The Symbol the call resolved to; null where it resolved to none. */
  readonly to: string | null
  readonly target: string
  readonly line: number
  /** How many calls `to` makes in turn, which opening it shows without loading its chunk first. */
  readonly calls: number
}

export interface GraphCaller {
  readonly from: string
  readonly lines: readonly number[]
  /** How many Symbols call `from` in turn, which opening it shows without loading its chunk first. */
  readonly callers: number
}

/** Every Symbol id, for the search box, loaded the first time it is used. */
export interface GraphIndex extends GraphDocumentBase {
  readonly kind: "index"
  readonly ids: readonly string[]
}

export type GraphDocument = GraphWorkspace | GraphChunk | GraphIndex
