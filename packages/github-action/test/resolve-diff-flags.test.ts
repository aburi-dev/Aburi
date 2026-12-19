import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { ABURI_COMMENT_BODY_MAX_BYTES } from "../src/comment"
import { runScript } from "./fixtures/scripts"

const scratch = useScratchWorkspace("resolve-diff-flags")

/** A CLI runner (`node <script>`) whose `diff --help` runs `body`. */
async function fakeCli(body: string): Promise<string[]> {
  await scratch.writeSource("cli.mjs", body)
  return [process.execPath, join(scratch.root, "cli.mjs")]
}

/** A CLI whose `diff --help` lists `flags`. */
function cliWith(...flags: string[]): Promise<string[]> {
  const help = ["Usage: aburi diff", "  --fail-on <spec>", ...flags.map((flag) => `  ${flag} <x>`)]
  return fakeCli(`process.stdout.write(${JSON.stringify(`${help.join("\n")}\n`)})\n`)
}

/** What a current @aburi/cli answers. */
function currentCli(): Promise<string[]> {
  return cliWith("--max-bytes", "--source-url", "--annotations")
}

/** A runner that cannot start the CLI, as `pnpm dlx` of a version that does not exist. */
function brokenCli(): Promise<string[]> {
  return fakeCli(`process.stderr.write("ERR_PNPM_NO_MATCHING_VERSION\\n")\nprocess.exit(1)\n`)
}

/** The step's inputs left at their defaults, in a workflow on github.com. */
const DEFAULTS = {
  MAX_BYTES: "",
  FORMAT: "both",
  SOURCE_LINKS: "true",
  SERVER_URL: "https://github.com",
  REPOSITORY: "acme/shop",
}

const LINKS = "https://github.com/acme/shop/blob/{commit}/{path}#L{line}"

const BUDGET = String(ABURI_COMMENT_BODY_MAX_BYTES)

function run(env: Record<string, string>, runner: readonly string[] = []) {
  return runScript("resolve-diff-flags.mjs", { env: { ...DEFAULTS, ...env }, args: runner })
}

/** The arguments as the script writes them, one to a line. */
function argv(...args: string[]): string {
  return args.map((arg) => `${arg}\n`).join("")
}

describe("resolve-diff-flags.mjs", () => {
  it("passes a comment's budget and this repository's links, once the CLI says it takes them", async () => {
    expect(await run({}, await currentCli())).toEqual({
      status: 0,
      stdout: argv("--max-bytes", BUDGET, "--source-url", LINKS),
      stderr: "",
    })
  })

  it("passes a caller's own budget through", async () => {
    const result = await run({ MAX_BYTES: "4000", SOURCE_LINKS: "false" }, await currentCli())
    expect(result).toEqual({ status: 0, stdout: argv("--max-bytes", "4000"), stderr: "" })
  })

  it("links to the server the workflow runs on", async () => {
    const result = await run(
      { MAX_BYTES: "0", SERVER_URL: "https://git.example.test/" },
      await currentCli(),
    )
    expect(result.stdout).toBe(
      argv("--source-url", "https://git.example.test/acme/shop/blob/{commit}/{path}#L{line}"),
    )
  })

  it.each([
    ["`max-bytes: 0` and `source-links: false`", { MAX_BYTES: "0", SOURCE_LINKS: "false" }],
    ["`format: json`, which writes no Markdown", { FORMAT: "json" }],
  ])("takes %s without probing anything", async (_, env) => {
    // No runner at all: reaching the probe would be an error, which is the assertion.
    expect(await run(env)).toEqual({ status: 0, stdout: "", stderr: "" })
  })

  it.each([
    [
      "annotations: check",
      { ANNOTATIONS: "check" },
      argv("--annotations", "--max-bytes", BUDGET, "--source-url", LINKS),
    ],
    [
      "annotations: review under format: json, which writes no Markdown",
      { ANNOTATIONS: "review", FORMAT: "json" },
      argv("--annotations"),
    ],
  ])("asks for annotations.json under %s", async (_, env, stdout) => {
    expect(await run(env, await currentCli())).toEqual({ status: 0, stdout, stderr: "" })
  })

  it("warns that nothing will be annotated against a CLI without --annotations", async () => {
    const result = await run(
      { ANNOTATIONS: "review" },
      await cliWith("--max-bytes", "--source-url"),
    )
    expect(result.stdout).toBe(argv("--max-bytes", BUDGET, "--source-url", LINKS))
    expect(result.stderr).toMatch(
      /^::warning::This @aburi\/cli has no --annotations, so annotations: review posts nothing\.[^\n]*\n$/,
    )
  })

  it.each(["64kb", "-1", "1.5", " 4000", "00"])(
    "is exit 2 on %j, which is not a byte count",
    async (value) => {
      const result = await run({ MAX_BYTES: value }, [process.execPath])
      expect(result.status).toBe(2)
      expect(result.stderr).toMatch(/^::error::max-bytes must be a non-negative integer/)
      expect(result.stdout).toBe("")
    },
  )

  it("renders uncapped, with a warning naming both upgrade routes, against a CLI without --max-bytes", async () => {
    const result = await run({}, await cliWith("--source-url"))
    expect(result.status).toBe(0)
    expect(result.stdout).toBe(argv("--source-url", LINKS))
    expect(result.stderr).toMatch(/^::warning::This @aburi\/cli has no --max-bytes[^\n]*\n$/)
    // `version` is meaningless under `cli: workspace`, where the CLI is the caller's own.
    expect(result.stderr).toContain("'version' input")
    expect(result.stderr).toContain("cli: workspace")
  })

  it("links nothing, and says nothing of it, against a CLI without --source-url", async () => {
    expect(await run({}, await cliWith("--max-bytes"))).toEqual({
      status: 0,
      stdout: argv("--max-bytes", BUDGET),
      stderr: "",
    })
  })

  it.each<[string, Record<string, string>, string]>([
    [
      "every flag it wanted",
      {},
      "::warning::Could not ask the CLI whether it supports --max-bytes and --source-url (exit 1): ERR_PNPM_NO_MATCHING_VERSION. diff.md is written without a size cap, and a report over 65536 bytes will be rejected when it is posted. The locations in diff.md are not linked.\n",
    ],
    [
      "the links alone under `max-bytes: 0`",
      { MAX_BYTES: "0" },
      "::warning::Could not ask the CLI whether it supports --source-url (exit 1): ERR_PNPM_NO_MATCHING_VERSION. The locations in diff.md are not linked.\n",
    ],
  ])(
    "does not blame the CLI for a probe that could not run, and names what %s was for",
    async (_, env, warning) => {
      expect(await run(env, await brokenCli())).toEqual({ status: 0, stdout: "", stderr: warning })
    },
  )

  it.each([
    [
      "however long the help text is",
      `process.stdout.write("  --max-bytes <n>\\n" + "x".repeat(2_000_000) + "\\n")\n`,
    ],
    ["in help text a CLI writes to stderr", `process.stderr.write("  --max-bytes <n>\\n")\n`],
  ])("finds a flag %s", async (_, body) => {
    const result = await run({ SOURCE_LINKS: "false" }, await fakeCli(body))
    expect(result).toEqual({ status: 0, stdout: argv("--max-bytes", BUDGET), stderr: "" })
  })
})
