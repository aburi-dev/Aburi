import { resolve } from "node:path"
import {
  GRAPH_INDEX_HTML,
  GRAPH_VIEWER_SCRIPT,
  type GraphFile,
  isGraphPage,
  type ProjectGraphInput,
  projectGraph,
  readGraphViewer,
} from "@aburi/graph-view"
import { GRAPH_DIRNAME, OUTPUT_DIR_SOURCES } from "../artifact-paths"
import { errorMessage, internalFault } from "../errors"
import { canonicalPath, relativeTo } from "../fs-probe"
import { escapeGlob } from "../glob"
import {
  type OutputArtefact,
  type OutputCommand,
  outputDirectoryOwner,
  refusedOutput,
  removeOutputDirectory,
  stagingGlobOf,
  writeOutputDirectory,
} from "../output-file"
import type { WarnFn } from "../warn"

function graphOutput(command: OutputCommand, outputDir: string): OutputArtefact {
  return { command, artefact: "the graph view", path: resolve(outputDir, GRAPH_DIRNAME) }
}

/** Who wrote what stands where the graph view under `outputDir` goes. */
function graphViewOwner(outputDir: string): Promise<"none" | "ours" | "other"> {
  return outputDirectoryOwner(graphOutput("scan", outputDir), GRAPH_INDEX_HTML, isGraphPage)
}

/**
 * {@link graphViewOwner}, for a step that writes nothing there. What cannot be read is no view of
 * Aburi's: the scan reports what it cannot read itself, and writing a view there fails on it.
 */
export function graphViewOwnerAsRead(outputDir: string): Promise<"none" | "ours" | "other"> {
  return graphViewOwner(outputDir).catch(() => "other" as const)
}

/**
 * Refuses a run that would replace something other than a graph view Aburi wrote, before it
 * changes anything.
 */
export async function claimGraphView(command: OutputCommand, outputDir: string): Promise<void> {
  if ((await graphViewOwner(outputDir)) !== "other") return
  const output = graphOutput(command, outputDir)
  throw refusedOutput(
    output,
    `${output.path} is not a graph view Aburi wrote, and --graph would replace it. Move it, or point ${OUTPUT_DIR_SOURCES} elsewhere.`,
  )
}

/** Removes the graph view under `outputDir`, if there is one. */
export async function removeGraphView(command: OutputCommand, outputDir: string): Promise<void> {
  await claimGraphView(command, outputDir)
  await removeOutputDirectory(graphOutput(command, outputDir))
}

/**
 * Writes the graph view of `input` to `graph/` under `outputDir`, in place of any earlier one, and
 * answers the path of the page that opens it.
 */
export async function writeGraphView(
  command: OutputCommand,
  outputDir: string,
  input: Pick<ProjectGraphInput, "ir" | "diff">,
  warn: WarnFn,
): Promise<string> {
  await claimGraphView(command, outputDir)
  const output = graphOutput(command, outputDir)
  const viewer = await readGraphViewer().catch((error: unknown) => {
    throw internalFault(" while reading the graph view's script", errorMessage(error), error)
  })
  const writtenAt = new Date().toISOString()
  function* files(): Generator<GraphFile, void, undefined> {
    yield { path: GRAPH_VIEWER_SCRIPT, contents: viewer }
    try {
      yield* projectGraph({ ...input, writtenAt })
    } catch (error) {
      throw internalFault(` while rendering ${output.artefact}`, errorMessage(error), error)
    }
  }
  await writeOutputDirectory(output, files(), warn)
  return resolve(output.path, GRAPH_INDEX_HTML)
}

/**
 * The patterns, relative to `root`, of what a scan passes over under `outputDir`: a graph view
 * Aburi wrote, and the directories one is staged in. Their scripts are no source of the workspace.
 */
export async function graphViewPassedOver(root: string, outputDir: string): Promise<string[]> {
  const where = relativeTo(await canonicalPath(root), await canonicalPath(outputDir))
  if (where === null) return []
  const prefix = where === "" ? "" : `${escapeGlob(where)}/`
  const patterns = [`${prefix}${stagingGlobOf(GRAPH_DIRNAME)}`]
  if ((await graphViewOwnerAsRead(outputDir)) === "ours")
    patterns.push(`${prefix}${escapeGlob(GRAPH_DIRNAME)}`)
  return patterns
}
