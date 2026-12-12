#!/usr/bin/env node
import { existsSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { cpus, totalmem } from "node:os"
import { resolve } from "node:path"
import {
  aburiCommit,
  aburiVersion,
  assertRunnable,
  bench,
  CAPTURED_OUTPUT_BYTES,
  cliEntry,
  hashFile,
  pluginRef,
  progressLine,
} from "@aburi/benchmark-public-repos/checkout.mjs"
import {
  countRecoverableParseErrors,
  scanRunFault,
  scrubPaths,
  summariseScans,
} from "@aburi/benchmark-public-repos/report.mjs"
import { generateCorpus, writeCorpus } from "./corpus.mjs"
import {
  exitCodeOf,
  measurementFaults,
  parseArgs,
  readOutcome,
  renderReport,
  SLA,
  slaBreaches,
} from "./report.mjs"

// Four times the threshold: a hang ends its run, and the report is written, well inside the job's
// own time limit.
const SCAN_TIMEOUT_MS = 4 * SLA.wallMs

async function main() {
  const options = parseArgs(process.argv.slice(2))
  assertRunnable(options.workDir)
  const corpusDir = resolve(options.workDir, "corpus")
  // Outside the corpus, and emptied before every run, so no run reads what an earlier one wrote.
  const outputDir = resolve(options.workDir, "out")
  const irPath = resolve(outputDir, "aburi.ir.json")
  const capture = (text) => scrubPaths(text, options.workDir).slice(0, CAPTURED_OUTPUT_BYTES)

  const corpus = generateCorpus()
  await rm(corpusDir, { recursive: true, force: true })
  const config = {
    ...corpus.config,
    languages: corpus.config.languages.map((ref) => pluginRef(ref)),
    frameworks: corpus.config.frameworks.map((ref) => pluginRef(ref)),
  }
  await writeCorpus(corpusDir, corpus.files, config)
  const sourceFiles = corpus.components.reduce((sum, component) => sum + component.files, 0)

  const cli = cliEntry()
  const args = [
    "scan",
    "--no-timestamp",
    "--concurrency",
    String(options.concurrency),
    "--output-dir",
    outputDir,
  ]
  const runs = []
  let failed = null
  for (let round = 0; round < options.warmup + options.runs && failed === null; round++) {
    const warm = round < options.warmup
    await rm(outputDir, { recursive: true, force: true })
    const measurement = await bench(cli, corpusDir, args, SCAN_TIMEOUT_MS)
    process.stderr.write(`${progressLine(`scan${warm ? " (warmup)" : ""}`, measurement)}\n`)
    const irWritten = existsSync(irPath)
    const fault = scanRunFault(measurement, irWritten)
    if (fault !== null) {
      const [index, of] = warm ? [round, options.warmup] : [round - options.warmup, options.runs]
      failed = {
        failed: warm ? "warmup" : "scan",
        fault: `run ${index + 1} of ${of}: ${fault}`,
        stderr: capture(measurement.stderr),
        ...(measurement.thrown == null ? {} : { thrown: capture(measurement.thrown) }),
      }
    } else if (!warm) {
      runs.push({ measurement, irWritten, hash: await hashFile(irPath) })
    }
  }

  const stderrs = runs.map((entry) => entry.measurement.stderr)
  const scan = failed ?? {
    ...summariseScans(runs, {
      totalFiles: sourceFiles,
      warnings: capture(stderrs.find((text) => text.trim() !== "") ?? ""),
    }),
    recoverableParseErrors: Math.max(...stderrs.map(countRecoverableParseErrors)),
  }
  const outcome = scan.failed ? null : readOutcome(JSON.parse(await readFile(irPath, "utf8")))
  const corpusShape = {
    files: sourceFiles,
    components: corpus.components,
    declarations: corpus.declarations,
  }
  const report = {
    startedAt: new Date().toISOString(),
    options: { runs: options.runs, warmup: options.warmup, concurrency: options.concurrency },
    generator: await aburiVersion(),
    ...(await aburiCommit()),
    environment: {
      node: process.version,
      platform: `${process.platform}-${process.arch}`,
      cpus: cpus().length,
      cpuModel: cpus()[0]?.model ?? "unknown",
      totalMemGiB: Math.round(totalmem() / 1024 ** 3),
    },
    corpus: corpusShape,
    scan,
    outcome,
    faults: measurementFaults(scan, outcome, corpusShape),
    breaches: slaBreaches(scan),
  }

  const markdown = renderReport(report)
  await mkdir(options.workDir, { recursive: true })
  await writeFile(resolve(options.workDir, "report.json"), `${JSON.stringify(report, null, 2)}\n`)
  await writeFile(resolve(options.workDir, "report.md"), markdown)
  process.stdout.write(markdown)
  process.exitCode = exitCodeOf(report, options)
}

await main()
