import { readdir } from "node:fs/promises"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CliError, runScan } from "../src"
import { defaultOutput, writeTypeScriptWorkspace } from "./workspace"

const FAILURE = "Maximum call stack size exceeded"

const failing = vi.hoisted(() => ({ step: "projection" as "projection" | "viewer" }))

vi.mock("@aburi/graph-view", async (importOriginal) => {
  const graphView = await importOriginal<typeof import("@aburi/graph-view")>()
  return {
    ...graphView,
    projectGraph: (...args: Parameters<typeof graphView.projectGraph>) => {
      if (failing.step === "projection") throw new RangeError(FAILURE)
      return graphView.projectGraph(...args)
    },
    readGraphViewer: () =>
      failing.step === "viewer" ? Promise.reject(new Error(FAILURE)) : graphView.readGraphViewer(),
  }
})

const workspace = useScratchWorkspace("graph-view-faults")

beforeEach(async () => {
  await writeTypeScriptWorkspace(workspace.root, "graph-view-faults-fixture")
})

describe("a graph view that cannot be written", () => {
  it.each([
    ["projection", "rendering the graph view"],
    ["viewer", "reading the graph view's script"],
  ] as const)("reports a failing %s as a bug in Aburi, and leaves no view", async (step, named) => {
    failing.step = step

    const error = await errorFrom(CliError, () => runScan({ cwd: workspace.root, graph: true }))

    expect(error.code).toBe("runtime-error")
    expect(error.message).toContain(`Internal error while ${named}: ${FAILURE}`)
    expect(error.message).toContain("This is a bug in Aburi")
    expect(
      (await readdir(defaultOutput(workspace.root))).filter((name) => name.includes("graph")),
    ).toEqual([])
  })
})
