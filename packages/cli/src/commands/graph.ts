import { resolve } from "node:path"
import type { ScanInput } from "@aburi/core"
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

type GraphViewOwner = Awaited<ReturnType<typeof outputDirectoryOwner>>

/** Who wrote what stands where the graph view `output` goes. */
function graphViewOwner(output: OutputArtefact): Promise<GraphViewOwner> {
  return outputDirectoryOwner(output, GRAPH_INDEX_HTML, isGraphPage)
}

// What cannot be read is no view of Aburi's: the scan reports what it cannot read itself, and
// writing a view there fails on it.
function ownerAsRead(output: OutputArtefact): Promise<GraphViewOwner> {
  return graphViewOwner(output).catch(() => "other" as const)
}

/** Who wrote what stands where the graph view under `outputDir` goes, for a step that writes none. */
export function graphViewOwnerAsRead(outputDir: string): Promise<GraphViewOwner> {
  return ownerAsRead(graphOutput("scan", outputDir))
}

/**
 * Refuses a run that would replace something other than a graph view Aburi wrote, before it
 * changes anything.
 */
export async function claimGraphView(command: OutputCommand, outputDir: string): Promise<void> {
  const output = graphOutput(command, outputDir)
  if ((await graphViewOwner(output)) !== "other") return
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
 * What a scan passes over wherever it stands, under this run's output directory or not: the graph
 * views Aburi wrote, and the directories one is staged in. Their scripts are no source of the
 * workspace.
 */
export const GRAPH_VIEWS_PASSED_OVER: Required<
  Pick<ScanInput, "passOver" | "passesOverDirectory">
> = {
  passOver: [`**/${stagingGlobOf(GRAPH_DIRNAME)}`],
  passesOverDirectory: async (directory, names) =>
    names.includes(GRAPH_INDEX_HTML) &&
    names.includes(GRAPH_VIEWER_SCRIPT) &&
    (await ownerAsRead({ command: "scan", artefact: "the graph view", path: directory })) ===
      "ours",
}
