import { compareStrings, projectSymbolChanges } from "@aburi/markdown-projection"
import {
  type DiffResult,
  headSymbolOf,
  type IR,
  type Symbol as IRSymbol,
  type SymbolChange,
} from "@aburi/types"
import {
  GRAPH_GLOBAL,
  type GraphChange,
  type GraphChanges,
  type GraphChunk,
  type GraphComponent,
  type GraphComponentSymbols,
  type GraphDocument,
  type GraphEdge,
  type GraphIndex,
  type GraphRemoved,
  type GraphSymbol,
  type GraphWorkspace,
} from "./model"
import { pageOf } from "./page"
import { GRAPH_INDEX_DATA, GRAPH_INDEX_HTML, GRAPH_WORKSPACE_DATA, graphChunkPath } from "./paths"

/** The most Symbols a chunk holds, unless one file alone declares more. */
export const CHUNK_SYMBOL_LIMIT = 2000

export interface ProjectGraphInput {
  readonly ir: IR
  /** The comparison to show over the graph; its head must be `ir`. */
  readonly diff: DiffResult | null
}

export interface GraphFile {
  /** Relative to the directory the view is written to, with `/` separators. */
  readonly path: string
  readonly contents: string
}

/**
 * The page and the data files of the view of `ir`, every one but the viewer's script, a file at a
 * time: the chunks together are as large as the IR.
 */
export function* projectGraph({
  ir,
  diff,
}: ProjectGraphInput): Generator<GraphFile, void, undefined> {
  const componentIndex = new Map<string, number>(
    ir.components.map((component, index) => [component.id, index]),
  )
  const overlay = diff === null ? null : changeOverlay(diff)
  const changes = overlay?.byHeadSymbol ?? new Map<string, GraphChange>()
  const slices = new Map<string, string>()
  for (const slice of diff?.slices ?? []) {
    for (const member of slice.members) slices.set(member, slice.id)
  }

  const byFile = new Map<string, IRSymbol[]>()
  for (const symbol of ir.symbols) {
    const inFile = byFile.get(symbol.source.file)
    if (inFile === undefined) byFile.set(symbol.source.file, [symbol])
    else inFile.push(symbol)
  }
  const files = [...byFile.keys()].sort(compareStrings)
  const fileIndex = new Map(files.map((file, index) => [file, index]))
  const componentOfFile = (file: string): number | null => {
    const component = byFile.get(file)?.[0]?.component ?? null
    return component === null ? null : (componentIndex.get(component) ?? null)
  }

  // Each Component's files, in path order, and then the files no Component holds.
  const ordered = [...files].sort((a, b) => {
    const left = componentOfFile(a) ?? Number.MAX_SAFE_INTEGER
    const right = componentOfFile(b) ?? Number.MAX_SAFE_INTEGER
    return left - right || compareStrings(a, b)
  })
  const fileChunks: number[] = new Array<number>(files.length).fill(0)
  const chunks: string[][] = []
  let current: string[] = []
  let currentSize = 0
  let currentComponent: number | null | undefined
  for (const file of ordered) {
    const size = byFile.get(file)?.length ?? 0
    const component = componentOfFile(file)
    const full = currentSize > 0 && currentSize + size > CHUNK_SYMBOL_LIMIT
    if (current.length > 0 && (component !== currentComponent || full)) {
      chunks.push(current)
      current = []
      currentSize = 0
    }
    currentComponent = component
    current.push(file)
    currentSize += size
    fileChunks[fileIndex.get(file) ?? 0] = chunks.length
  }
  if (current.length > 0) chunks.push(current)

  const callers = callersOf(ir.symbols)
  const graphSymbol = (symbol: IRSymbol): GraphSymbol => ({
    id: symbol.id,
    name: symbol.name,
    kind: symbol.kind,
    extKind: symbol.extKind,
    component: componentIndex.get(symbol.component ?? "") ?? null,
    file: fileIndex.get(symbol.source.file) ?? 0,
    startLine: symbol.source.startLine,
    endLine: symbol.source.endLine,
    visibility: symbol.visibility,
    dropped: symbol.dropped,
    dropReason: symbol.dropReason,
    boundaries: symbol.decorators.filter(({ boundary }) => boundary).map(({ raw }) => raw),
    effects: symbol.effects.map((effect) => ({
      id: effect.id,
      target: effect.target,
      line: effect.line ?? null,
      via: effect.derivedFrom ?? [],
      confidence: effect.confidence,
    })),
    calls: symbol.calls.map((call) => ({
      to: call.resolved,
      target: call.target,
      line: call.line,
    })),
    callers: callers.get(symbol.id) ?? [],
    change: changes.get(symbol.id) ?? null,
    slice: slices.get(symbol.id) ?? null,
  })

  const symbolsIn = (members: readonly IRSymbol[], chunkIndexes: ReadonlySet<number>) => {
    const effects = new Map<string, number>()
    for (const symbol of members) {
      if (symbol.dropped) continue
      const own = new Set(
        symbol.effects.filter(({ propagated }) => propagated !== true).map(({ id }) => id),
      )
      for (const id of own) effects.set(id, (effects.get(id) ?? 0) + 1)
    }
    return {
      symbols: members.filter(({ dropped }) => !dropped).length,
      chunks: [...chunkIndexes].sort((a, b) => a - b),
      effects: [...effects].sort(([a, m], [b, n]) => n - m || compareStrings(a, b)),
      changed: members.filter(({ id }) => changes.has(id)).length,
    } satisfies GraphComponentSymbols
  }
  const filesOf = new Map<number | null, string[]>()
  for (const file of ordered) {
    const component = componentOfFile(file)
    const owned = filesOf.get(component)
    if (owned === undefined) filesOf.set(component, [file])
    else owned.push(file)
  }
  const summaryOf = (component: number | null): GraphComponentSymbols => {
    const owned = filesOf.get(component) ?? []
    return symbolsIn(
      owned.flatMap((file) => byFile.get(file) ?? []),
      new Set(owned.map((file) => fileChunks[fileIndex.get(file) ?? 0] ?? 0)),
    )
  }

  const components: GraphComponent[] = ir.components.map((component, index) => ({
    id: component.id,
    name: component.name,
    roots: component.roots,
    languages: component.languages,
    frameworks: component.frameworks ?? [],
    ...summaryOf(index),
  }))
  const unassigned = summaryOf(null)

  const workspace: GraphWorkspace = {
    kind: "workspace",
    title: diff === null ? "aburi scan" : `aburi diff ${diff.base.ref}..${diff.head.ref}`,
    generator: `${ir.generator.name} ${ir.generator.version}`,
    generatedAt: ir.generatedAt ?? null,
    languages: [...ir.workspace.languages].sort(compareStrings),
    files,
    fileChunks,
    chunkCount: chunks.length,
    components,
    edges: componentEdges(ir, componentIndex),
    unassigned: unassigned.symbols === 0 && unassigned.chunks.length === 0 ? null : unassigned,
    changes: overlay?.changes ?? null,
  }
  const index: GraphIndex = {
    kind: "index",
    ids: ir.symbols.map(({ id }) => id).sort(compareStrings),
  }
  yield { path: GRAPH_INDEX_HTML, contents: pageOf(workspace.title) }
  yield { path: GRAPH_WORKSPACE_DATA, contents: dataFile(workspace) }
  yield { path: GRAPH_INDEX_DATA, contents: dataFile(index) }
  for (const [chunkIndex, chunkFiles] of chunks.entries()) {
    const chunk: GraphChunk = {
      kind: "chunk",
      index: chunkIndex,
      symbols: chunkFiles.flatMap((file) => (byFile.get(file) ?? []).map(graphSymbol)),
    }
    yield { path: graphChunkPath(chunkIndex), contents: dataFile(chunk) }
  }
}

const DATA_OPENING = `${GRAPH_GLOBAL}(`
const DATA_CLOSING = ");\n"

/** A script that hands `document` to the viewer. */
function dataFile(document: GraphDocument): string {
  return `${DATA_OPENING}${JSON.stringify(document)}${DATA_CLOSING}`
}

/** The document a data file hands the viewer. */
export function graphDocumentOf(contents: string): GraphDocument {
  if (!contents.startsWith(DATA_OPENING) || !contents.endsWith(DATA_CLOSING)) {
    throw new Error(`A graph data file calls ${GRAPH_GLOBAL} with one document, and nothing else.`)
  }
  return JSON.parse(contents.slice(DATA_OPENING.length, -DATA_CLOSING.length)) as GraphDocument
}

function callersOf(symbols: readonly IRSymbol[]): Map<string, { from: string; lines: number[] }[]> {
  const lines = new Map<string, Map<string, Set<number>>>()
  for (const caller of symbols) {
    for (const call of caller.calls) {
      if (call.resolved === null) continue
      let byCaller = lines.get(call.resolved)
      if (byCaller === undefined) {
        byCaller = new Map()
        lines.set(call.resolved, byCaller)
      }
      const at = byCaller.get(caller.id)
      if (at === undefined) byCaller.set(caller.id, new Set([call.line]))
      else at.add(call.line)
    }
  }
  return new Map(
    [...lines].map(([callee, byCaller]) => [
      callee,
      [...byCaller]
        .sort(([a], [b]) => compareStrings(a, b))
        .map(([from, at]) => ({ from, lines: [...at].sort((a, b) => a - b) })),
    ]),
  )
}

/** The dependencies between Components, one edge for each ordered pair they join. */
function componentEdges(ir: IR, componentIndex: ReadonlyMap<string, number>): GraphEdge[] {
  const edges = new Map<
    string,
    { from: number; to: number; via: Set<string>; effects: Set<string> }
  >()
  for (const dependency of ir.dependencies) {
    const from = componentIndex.get(dependency.from)
    const to = componentIndex.get(dependency.to)
    if (from === undefined || to === undefined || from === to) continue
    const key = `${from}>${to}`
    let edge = edges.get(key)
    if (edge === undefined) {
      edge = { from, to, via: new Set(), effects: new Set() }
      edges.set(key, edge)
    }
    edge.via.add(dependency.via)
    if (dependency.effect !== null) edge.effects.add(dependency.effect)
  }
  return [...edges.values()]
    .sort((a, b) => a.from - b.from || a.to - b.to)
    .map(({ from, to, via, effects }) => ({
      from,
      to,
      via: [...via].sort(compareStrings),
      effects: [...effects].sort(compareStrings),
    }))
}

interface ChangeOverlay {
  /** What the diff says of each Symbol the head holds, by its id. */
  readonly byHeadSymbol: ReadonlyMap<string, GraphChange>
  readonly changes: GraphChanges
}

function changeOverlay(diff: DiffResult): ChangeOverlay {
  const projections = projectSymbolChanges(diff.symbols)
  const byHeadSymbol = new Map<string, GraphChange>()
  const removed: GraphRemoved[] = []
  for (const [index, change] of diff.symbols.entries()) {
    const projection = projections[index]
    if (projection === undefined) continue
    const graphChange = { status: change.status, ...projection }
    const head = headSymbolOf(change)
    if (head !== null) {
      byHeadSymbol.set(head.id, graphChange)
      continue
    }
    const { symbol } = absentSide(change)
    removed.push({
      id: symbol.id,
      name: symbol.name,
      kind: symbol.kind,
      file: symbol.source.file,
      line: symbol.source.startLine,
      change: graphChange,
    })
  }
  const { summary } = diff
  return {
    byHeadSymbol,
    changes: {
      base: diff.base.ref,
      head: diff.head.ref,
      counts: {
        added: summary.added,
        removed: summary.removed,
        changed: summary.changed,
        moved: summary.moved,
        movedChanged: summary.movedChanged,
        droppedToggled: summary.droppedToggled,
        unknown: summary.unknown ?? 0,
      },
      slices: diff.slices.map(({ id, members }) => ({ id, members })),
      removed: removed.sort((a, b) => compareStrings(a.id, b.id)),
    },
  }
}

/** The base's side of a change the head holds no Symbol for. */
function absentSide(change: SymbolChange): { readonly symbol: IRSymbol } {
  return "symbol" in change ? change : { symbol: change.before }
}
