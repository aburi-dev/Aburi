import { readFile } from "node:fs/promises"
import { GRAPH_VIEWER_SCRIPT } from "./paths"

export type {
  GraphAbsent,
  GraphCall,
  GraphCaller,
  GraphChange,
  GraphChangeCounts,
  GraphChanges,
  GraphChunk,
  GraphComponent,
  GraphComponentSymbols,
  GraphDocument,
  GraphEdge,
  GraphEffect,
  GraphIndex,
  GraphPlace,
  GraphSlice,
  GraphSymbol,
  GraphWorkspace,
} from "./model"
export { GRAPH_GLOBAL } from "./model"
export { isGraphPage } from "./page"
export {
  GRAPH_INDEX_DATA,
  GRAPH_INDEX_HTML,
  GRAPH_VIEWER_SCRIPT,
  GRAPH_WORKSPACE_DATA,
  graphChunkPath,
} from "./paths"
export {
  CHUNK_SYMBOL_LIMIT,
  type GraphFile,
  graphDocumentOf,
  type ProjectGraphInput,
  projectGraph,
} from "./project"

/** The viewer's script, which the build writes beside this module, for the page to load. */
export function readGraphViewer(): Promise<string> {
  return readFile(new URL(`./${GRAPH_VIEWER_SCRIPT}`, import.meta.url), "utf8")
}
