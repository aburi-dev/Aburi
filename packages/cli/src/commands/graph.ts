import { resolve } from "node:path"
import {
  GRAPH_INDEX_HTML,
  GRAPH_VIEWER_SCRIPT,
  type GraphFile,
  type ProjectGraphInput,
  projectGraph,
  readGraphViewer,
} from "@aburi/graph-view"
import { GRAPH_DIRNAME } from "../artifact-paths"
import {
  type OutputArtefact,
  type OutputCommand,
  removeOutputDirectory,
  writeOutputDirectory,
} from "../output-file"

function graphOutput(command: OutputCommand, outputDir: string): OutputArtefact {
  return { command, artefact: "the graph view", path: resolve(outputDir, GRAPH_DIRNAME) }
}

/** Removes the graph view under `outputDir`, if there is one. */
export function removeGraphView(command: OutputCommand, outputDir: string): Promise<void> {
  return removeOutputDirectory(graphOutput(command, outputDir))
}

/**
 * Writes the graph view of `input` to `graph/` under `outputDir`, in place of any earlier one, and
 * answers the path of the page that opens it.
 */
export async function writeGraphView(
  command: OutputCommand,
  outputDir: string,
  input: ProjectGraphInput,
): Promise<string> {
  const viewer = await readGraphViewer()
  const output = graphOutput(command, outputDir)
  function* files(): Generator<GraphFile, void, undefined> {
    yield { path: GRAPH_VIEWER_SCRIPT, contents: viewer }
    yield* projectGraph(input)
  }
  await writeOutputDirectory(output, files())
  return resolve(output.path, GRAPH_INDEX_HTML)
}
