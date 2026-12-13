import type { GraphChunk, GraphIndex, GraphSymbol, GraphWorkspace } from "../model"
import { GRAPH_INDEX_DATA, graphChunkPath } from "../paths"

/**
 * Starts running the data file at `path`, relative to the page, and calls `settled` once it has run
 * or has failed to load. A data file that ran hands its document over before `settled` is called.
 */
export type LoadScript = (path: string, settled: () => void) => void

interface Pending<T> {
  readonly promise: Promise<T>
  readonly done: boolean
  resolve(value: T): void
  reject(error: Error): void
}

function pending<T>(): Pending<T> {
  let resolve: (value: T) => void = () => {}
  let reject: (error: Error) => void = () => {}
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  const waiting = {
    promise,
    done: false,
    resolve(value: T) {
      waiting.done = true
      resolve(value)
    },
    reject(error: Error) {
      waiting.done = true
      reject(error)
    },
  }
  return waiting
}

const SYMBOL_ID_FILE = /^[a-z][a-z0-9]*:([^#]+)#/

const STALE = "The view was written again since this page opened it: reload the page."

/** The documents of one view, each loaded the first time it is asked for. */
export class GraphStore {
  readonly #chunks = new Map<number, Pending<GraphChunk>>()
  readonly #symbols = new Map<string, GraphSymbol>()
  readonly #fileIndex: ReadonlyMap<string, number>
  #index: Pending<GraphIndex> | null = null

  constructor(
    readonly workspace: GraphWorkspace,
    private readonly load: LoadScript,
  ) {
    this.#fileIndex = new Map(workspace.files.map((file, index) => [file, index]))
  }

  /**
   * Takes a document a data file handed over. One a later run wrote, while this page held the view
   * an earlier one wrote, is refused: its files would be read against the earlier run's.
   */
  receive(document: GraphChunk | GraphIndex): void {
    if (document.run !== this.workspace.run) {
      const stale = new Error(STALE)
      if (document.kind === "index") {
        this.#indexPending().reject(stale)
        this.#index = null
      } else {
        this.#chunkPending(document.index).reject(stale)
        this.#chunks.delete(document.index)
      }
      return
    }
    if (document.kind === "index") {
      this.#indexPending().resolve(document)
      return
    }
    for (const symbol of document.symbols) this.#symbols.set(symbol.id, symbol)
    this.#chunkPending(document.index).resolve(document)
  }

  chunk(index: number): Promise<GraphChunk> {
    const known = this.#chunks.get(index)
    if (known !== undefined) return known.promise
    const waiting = this.#chunkPending(index)
    const path = graphChunkPath(index)
    this.load(path, () => {
      if (waiting.done) return
      // Forgotten, so that the next view to ask tries again.
      this.#chunks.delete(index)
      waiting.reject(new Error(`${path} could not be loaded.`))
    })
    return waiting.promise
  }

  index(): Promise<GraphIndex> {
    if (this.#index !== null) return this.#index.promise
    const waiting = this.#indexPending()
    this.load(GRAPH_INDEX_DATA, () => {
      if (waiting.done) return
      this.#index = null
      waiting.reject(new Error(`${GRAPH_INDEX_DATA} could not be loaded.`))
    })
    return waiting.promise
  }

  /** The chunk holding the Symbol `id`; null for an id whose file the workspace does not hold. */
  chunkOf(id: string): number | null {
    const file = SYMBOL_ID_FILE.exec(id)?.[1]
    const index = file === undefined ? undefined : this.#fileIndex.get(file)
    return index === undefined ? null : (this.workspace.fileChunks[index] ?? null)
  }

  /** The Symbol `id`, once its chunk is loaded; null for one no chunk holds. */
  async symbol(id: string): Promise<GraphSymbol | null> {
    const known = this.#symbols.get(id)
    if (known !== undefined) return known
    const chunk = this.chunkOf(id)
    if (chunk === null) return null
    await this.chunk(chunk)
    return this.#symbols.get(id) ?? null
  }

  /** The Symbol `id` if its chunk is loaded already. */
  loadedSymbol(id: string): GraphSymbol | null {
    return this.#symbols.get(id) ?? null
  }

  #chunkPending(index: number): Pending<GraphChunk> {
    let waiting = this.#chunks.get(index)
    if (waiting === undefined) {
      waiting = pending()
      this.#chunks.set(index, waiting)
    }
    return waiting
  }

  #indexPending(): Pending<GraphIndex> {
    this.#index ??= pending()
    return this.#index
  }
}
