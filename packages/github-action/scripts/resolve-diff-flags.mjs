import { spawnSync } from "node:child_process"

const DEFAULT_BUDGET = 65507

const INPUT_ERROR = 2

/** One line: the Checks UI shows the first line of an annotation and nothing after it. */
function annotate(level, message) {
  process.stderr.write(`::${level}::${message.replace(/\s+/g, " ").trim()}\n`)
}

/**
 * The flags this run wants to pass, each with its value (`null` for a switch), what the run loses
 * without it and, where an older CLI is worth a warning, what to say when the CLI lacks it.
 */
function wantedFlags(env) {
  const wanted = []
  const annotations = env.ANNOTATIONS || "none"
  if (annotations !== "none") {
    wanted.push({
      flag: "--annotations",
      value: null,
      unasked: `No annotations.json is written, so annotations: ${annotations} posts nothing.`,
      missing: `This @aburi/cli has no --annotations, so annotations: ${annotations} posts nothing. Upgrade the CLI: the 'version' input under cli: dlx, or your project's own @aburi/cli under cli: workspace.`,
    })
  }
  // Every other flag shapes diff.md, which `format: json` does not write.
  if ((env.FORMAT ?? "both") === "json") return wanted
  const rawMaxBytes = env.MAX_BYTES ?? ""
  if (rawMaxBytes !== "0") {
    wanted.push({
      flag: "--max-bytes",
      value: rawMaxBytes === "" ? String(DEFAULT_BUDGET) : rawMaxBytes,
      unasked:
        "diff.md is written without a size cap, and a report over 65536 bytes will be rejected when it is posted.",
      missing:
        "This @aburi/cli has no --max-bytes, so diff.md is written in full. A report over 65536 bytes is rejected by GitHub when it is posted. Upgrade the CLI: the 'version' input under cli: dlx, or your project's own @aburi/cli under cli: workspace.",
    })
  }
  const server = (env.SERVER_URL ?? "").replace(/\/+$/, "")
  const repository = env.REPOSITORY ?? ""
  if (env.SOURCE_LINKS === "true" && server !== "" && repository !== "") {
    wanted.push({
      flag: "--source-url",
      value: `${server}/${repository}/blob/{commit}/{path}#L{line}`,
      unasked: "The locations in diff.md are not linked.",
      // Plain locations are what a CLI without the flag always wrote, and a warning on every run
      // of a pinned older CLI would be noise.
      missing: null,
    })
  }
  return wanted
}

/** What `diff --help` answers, or why it could not be asked. */
function askForHelp(runner) {
  const probe = spawnSync(runner[0], [...runner.slice(1), "diff", "--help"], {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  })
  const output = `${probe.stdout ?? ""}${probe.stderr ?? ""}`
  if (probe.error === undefined && probe.status === 0) return { help: output }
  const reason =
    probe.error instanceof Error ? probe.error.message : `exit ${String(probe.status ?? "unknown")}`
  const firstLine = output.split("\n").find((line) => line.trim() !== "") ?? "<no output>"
  return { reason, firstLine }
}

function main() {
  const rawMaxBytes = process.env.MAX_BYTES ?? ""
  const runner = process.argv.slice(2)

  if (rawMaxBytes !== "" && !/^(0|[1-9][0-9]*)$/.test(rawMaxBytes)) {
    annotate(
      "error",
      `max-bytes must be a non-negative integer, or empty (got '${rawMaxBytes}'). Empty means ${DEFAULT_BUDGET}, the largest report a GitHub comment can hold; 0 means no cap.`,
    )
    process.exitCode = INPUT_ERROR
    return
  }
  const wanted = wantedFlags(process.env)
  if (wanted.length === 0) return

  if (runner.length === 0) {
    annotate("error", "resolve-diff-flags.mjs needs the CLI runner as its arguments.")
    process.exitCode = INPUT_ERROR
    return
  }

  const asked = askForHelp(runner)
  if (asked.help === undefined) {
    const flags = wanted.map(({ flag }) => flag).join(" and ")
    const losses = wanted.map(({ unasked }) => unasked).join(" ")
    annotate(
      "warning",
      `Could not ask the CLI whether it supports ${flags} (${asked.reason}): ${asked.firstLine}. ${losses}`,
    )
    return
  }

  const passed = []
  for (const { flag, value, missing } of wanted) {
    if (asked.help.includes(flag)) passed.push(...(value === null ? [flag] : [flag, value]))
    else if (missing !== null) annotate("warning", missing)
  }
  process.stdout.write(passed.map((argument) => `${argument}\n`).join(""))
}

main()
