import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { recordingLogger } from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { type DiffOptions, type DiffReport, runDiff } from "../src"

export interface DiffRun {
  report: DiffReport
  /** The `diff.json` the run wrote. */
  diff: DiffResult
  warnings: string[]
}

/**
 * `runDiff` over `refSpec` from `cwd`, writing to `out` there unless `options` say otherwise, with
 * its warnings recorded and its `diff.json` read back.
 */
export async function diffIn(
  cwd: string,
  refSpec: string,
  options: DiffOptions = {},
): Promise<DiffRun> {
  const log = recordingLogger()
  const report = await runDiff({
    cwd,
    refSpec,
    outputDir: resolve(cwd, "out"),
    warn: log.warn,
    ...options,
  })
  const diff = JSON.parse(await readFile(report.diffJsonPath ?? "", "utf8")) as DiffResult
  return { report, diff, warnings: log.warnings }
}
