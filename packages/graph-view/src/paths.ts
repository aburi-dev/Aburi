/** Where each file of a view sits, relative to the directory the view is written to. */

export const GRAPH_INDEX_HTML = "index.html"
export const GRAPH_VIEWER_SCRIPT = "viewer.js"
export const GRAPH_WORKSPACE_DATA = "data/workspace.js"
export const GRAPH_INDEX_DATA = "data/index.js"

export function graphChunkPath(index: number): string {
  return `data/chunks/${index}.js`
}
