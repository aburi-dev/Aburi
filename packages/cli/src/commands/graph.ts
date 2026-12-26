import { join, resolve } from "node:path"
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
import { CliError, errorCode, errorMessage, internalFault } from "../errors"
import { ABSENT_ERRNOS } from "../fs-probe"
import {
  type OutputArtefact,
  type OutputCommand,
  outputDirectoryOwner,
  readMarkerOpening,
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

/**
 * Who wrote what stands where the graph view under `outputDir` goes, for a step that writes none.
 * What cannot be read is no view of Aburi's, so at worst its changes start a scan they need not.
 */
export async function graphViewOwnerAsRead(outputDir: string): Promise<GraphViewOwner> {
  try {
    return await graphViewOwner(graphOutput("scan", outputDir))
  } catch (error) {
    if (error instanceof CliError && errorCode(error.cause) !== null) return "other"
    throw error
  }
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
  input: Pick<ProjectGraphInput, "ir" | "diff" | "changedSource">,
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
 * workspace. One answer serves every walk of a run, so a view is told, and warned of, once.
 */
export function graphViewsPassedOver(
  warn: WarnFn,
): Required<Pick<ScanInput, "passOver" | "passesOverDirectory">> {
  const told = new Map<string, Promise<boolean>>()
  return {
    passOver: [`**/${stagingGlobOf(GRAPH_DIRNAME)}`],
    passesOverDirectory: async (directory, names) => {
      if (!names.includes(GRAPH_INDEX_HTML) || !names.includes(GRAPH_VIEWER_SCRIPT)) return false
      const answer = told.get(directory) ?? isGraphView(directory, warn)
      told.set(directory, answer)
      return answer
    },
  }
}

// No language reads the page, so the scan itself never says it could not be read.
async function isGraphView(directory: string, warn: WarnFn): Promise<boolean> {
  const page = join(directory, GRAPH_INDEX_HTML)
  try {
    const opening = await readMarkerOpening(page)
    return opening !== null && isGraphPage(opening)
  } catch (error) {
    const code = errorCode(error)
    if (code === null) throw error
    if (!ABSENT_ERRNOS.has(code)) {
      warn(
        `${page} could not be read to tell whether ${directory} is a graph view Aburi wrote, so its scripts are read as source: ${errorMessage(error)}`,
      )
    }
    return false
  }
}
