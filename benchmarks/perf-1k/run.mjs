#!/usr/bin/env node
import { createHash } from "node:crypto"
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
  pluginRef,
} from "@aburi/benchmark-public-repos/checkout.mjs"
import { scrubPaths, summariseScans } from "@aburi/benchmark-public-repos/report.mjs"
import { generateCorpus, writeCorpus } from "./corpus.mjs"
import { measurementFaults, parseArgs, readOutcome, renderReport, slaBreaches } from "./report.mjs"

const SCAN_TIMEOUT_MS = 600_000

async function hashFile(path) {
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex")
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  assertRunnable(options.workDir)
  const corpusDir = resolve(options.workDir, "corpus")
  // Outside the corpus, and emptied before every run, so no run reads what an earlier one wrote.
  const outputDir = resolve(options.workDir, "out")
  const irPath = resolve(outputDir, "aburi.ir.json")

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
  let warnings = ""
  for (let round = 0; round < options.warmup + options.runs; round++) {
    const warm = round < options.warmup
    await rm(outputDir, { recursive: true, force: true })
    const measurement = await bench(cli, corpusDir, args, SCAN_TIMEOUT_MS)
    process.stderr.write(
      `scan${warm ? " (warmup)" : ""} ${measurement.wallMs?.toFixed(0)} ms · ` +
        `${(measurement.maxRssKb / 1024).toFixed(0)} MiB (exit ${measurement.exitCode})\n`,
    )
    warnings = scrubPaths(measurement.stderr, options.workDir).slice(0, CAPTURED_OUTPUT_BYTES)
    if (warm) continue
    const irWritten = existsSync(irPath)
    runs.push({ measurement, irWritten, hash: irWritten ? await hashFile(irPath) : null })
  }

  const scan = summariseScans(runs, { totalFiles: sourceFiles, warnings })
  const outcome = scan.failed ? null : readOutcome(JSON.parse(await readFile(irPath, "utf8")))
  const corpusShape = { files: sourceFiles, components: corpus.components }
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

  if (report.faults.length > 0 || (options.failOnSla && report.breaches.length > 0)) {
    process.exitCode = 1
  }
}

await main()
