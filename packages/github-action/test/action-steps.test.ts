import { mkdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { parseOutputs, runStep } from "./fixtures/scripts"

const scratch = useScratchWorkspace("action-steps")

const ACTION_PATH = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const saying = (text: string) => expect.stringContaining(text)

/** Runs a step body with `$GITHUB_OUTPUT` at a fresh file, and reads that file back. */
async function step(name: string, env: Record<string, string>) {
  const output = join(scratch.root, "github-output")
  await writeFile(output, "")
  const result = await runStep(name, { cwd: scratch.root, env: { ...env, GITHUB_OUTPUT: output } })
  return { ...result, outputs: parseOutputs(await readFile(output, "utf8")) }
}

/** What the "validate inputs" step reads when every input is left at its default. */
const DEFAULT_INPUTS = {
  FORMAT: "both",
  COMMENT: "true",
  CLI: "dlx",
  MAX_BYTES: "",
  OUTPUT_DIR: ".aburi",
  PNPM_VERSION: "",
  PR_NUMBER: "",
  SOURCE_LINKS: "true",
  ANNOTATIONS: "none",
  POST_ANNOTATIONS: "true",
}

/** An action directory whose resolver is a stand-in with `source` as its whole program. */
async function actionWithResolver(source: string): Promise<string> {
  const dir = join(scratch.root, "action")
  await mkdir(join(dir, "scripts"), { recursive: true })
  await writeFile(join(dir, "scripts", "resolve-refspec.mjs"), source)
  return dir
}

// On Windows `bash` on PATH can be WSL's launcher rather than the Git Bash a `shell: bash` step uses.
describe.skipIf(process.platform === "win32")("the action's step bodies", () => {
  it.each([
    {
      answer: "one line",
      source: 'process.stdout.write("a..b")',
      status: 0,
      outputs: { value: "a..b" },
    },
    {
      answer: "one line and its newline",
      source: 'process.stdout.write("a..b\\n")',
      status: 0,
      outputs: { value: "a..b" },
    },
    {
      answer: "a refusal",
      source: "process.exitCode = 2",
      status: 2,
      outputs: { "cli-exit-code": "2" },
    },
    { answer: "nothing", source: "", status: 1, outputs: { "cli-exit-code": "1" } },
    {
      answer: "two lines",
      source: 'process.stdout.write("a..b\\nvalue=c..d")',
      status: 1,
      outputs: { "cli-exit-code": "1" },
    },
  ])(
    "refspec-step.sh, after a resolver that answers $answer, exits $status",
    async ({ source, status, outputs }) => {
      const actionPath = await actionWithResolver(source)
      const result = await step("refspec-step.sh", { GITHUB_ACTION_PATH: actionPath })
      expect(result.status).toBe(status)
      expect(result.outputs).toEqual(outputs)
    },
  )

  it("refspec-step.sh keeps a multi-line refspec input out of the step's output", async () => {
    const result = await step("refspec-step.sh", {
      GITHUB_ACTION_PATH: ACTION_PATH,
      INPUT_REFSPEC: "main..HEAD\nvalue=a..b",
    })
    expect(result.status).toBe(2)
    expect(result.outputs).toEqual({ "cli-exit-code": "2" })
  })

  it.each<[string, Record<string, string>]>([
    ["every default", {}],
    ["pr-number 12", { PR_NUMBER: "12" }],
    ["max-bytes 0", { MAX_BYTES: "0" }],
    ["format json under comment: false", { FORMAT: "json", COMMENT: "false" }],
    ["source-links false", { SOURCE_LINKS: "false" }],
    ["annotations check", { ANNOTATIONS: "check" }],
    ["annotations review", { ANNOTATIONS: "review" }],
    ["post-annotations false", { ANNOTATIONS: "review", POST_ANNOTATIONS: "false" }],
    [
      "a pnpm-version with a line break under cli: workspace, which never reads it",
      { CLI: "workspace", PNPM_VERSION: "10\nx" },
    ],
  ])("validate-inputs.sh accepts %s", async (_, inputs) => {
    const result = await step("validate-inputs.sh", { ...DEFAULT_INPUTS, ...inputs })

    expect(result.status).toBe(0)
    expect(result.outputs).toEqual({})
    expect(result.stderr).toBe("")
  })

  it.each<[string, Record<string, string>, string]>([
    ["pr-number 0", { PR_NUMBER: "0" }, "pr-number must be a positive integer, or empty"],
    ["pr-number 01", { PR_NUMBER: "01" }, "pr-number must be a positive integer, or empty"],
    ["pr-number ' 12'", { PR_NUMBER: " 12" }, "pr-number must be a positive integer, or empty"],
    [
      "a pr-number with a second line",
      { PR_NUMBER: "12\nnumber=99" },
      "pr-number must be a positive integer, or empty",
    ],
    [
      "a pr-number whose second line is a number",
      { PR_NUMBER: "abc\n7" },
      "pr-number must be a positive integer, or empty",
    ],
    [
      "a max-bytes whose first line is a number",
      { MAX_BYTES: "5\nabc" },
      "max-bytes must be a non-negative integer, or empty",
    ],
    ["format yaml", { FORMAT: "yaml" }, "format must be one of: json | md | both"],
    [
      "format json under comment: true",
      { FORMAT: "json" },
      "comment=true requires format to include markdown",
    ],
    ["comment yes", { COMMENT: "yes" }, "comment must be true or false"],
    ["source-links yes", { SOURCE_LINKS: "yes" }, "source-links must be true or false"],
    ["cli npx", { CLI: "npx" }, "cli must be one of: dlx | workspace"],
    [
      "annotations true",
      { ANNOTATIONS: "true" },
      "annotations must be one of: none | check | review",
    ],
    ["post-annotations no", { POST_ANNOTATIONS: "no" }, "post-annotations must be true or false"],
    ["an empty output-dir", { OUTPUT_DIR: "" }, "output-dir must not be empty."],
    [
      "an output-dir with a line break",
      { OUTPUT_DIR: ".aburi\nx" },
      "output-dir must not hold a line break.",
    ],
    [
      "a pnpm-version with a line break under cli: dlx",
      { PNPM_VERSION: "10\nx" },
      "pnpm-version must not hold a line break.",
    ],
  ])("validate-inputs.sh refuses %s with exit 2", async (_, inputs, says) => {
    const result = await step("validate-inputs.sh", { ...DEFAULT_INPUTS, ...inputs })

    expect(result.status).toBe(2)
    expect(result.outputs).toEqual({ "cli-exit-code": "2" })
    expect(result.stderr).toEqual(saying(`::error::${says}`))
  })

  it.each([
    ["a clean diff", { DIFF_EXIT: "0" }, 0, ""],
    ["a tripped gate", { DIFF_EXIT: "3" }, 3, saying("::error::aburi diff exited with status 3")],
    ["a refused ref spec", { REFSPEC_EXIT: "2" }, 2, saying("before aburi diff ran")],
    ["a rejected input", { INPUTS_EXIT: "2" }, 2, saying("before aburi diff ran")],
    ["no code at all", {}, 1, saying("::error::The action stopped before aburi diff ran")],
  ])("exit-code-step.sh passes on %s as a number", async (_, env, status, stderr) => {
    const result = await step("exit-code-step.sh", env)
    expect(result.status).toBe(status)
    expect(result.outputs).toEqual({ "cli-exit-code": String(status) })
    expect(result.stderr).toEqual(stderr)
  })

  it.each([
    ["pr-number alone", { PR_INPUT: "12", EVENT_PR: "" }, "12"],
    ["the event's own number", { PR_INPUT: "", EVENT_PR: "7" }, "7"],
    ["pr-number over the event's", { PR_INPUT: "12", EVENT_PR: "7" }, "12"],
  ])("pr-number-step.sh comments on %s", async (_, env, number) => {
    const result = await step("pr-number-step.sh", { ...env, MARKDOWN_PATH: "/w/.aburi/diff.md" })

    expect(result.status).toBe(0)
    expect(result.outputs).toEqual({ number })
    expect(result.stderr).toBe("")
  })

  it.each<[string, Record<string, string>]>([
    ["a push", { GITHUB_EVENT_NAME: "push" }],
    ["an event it is not told the name of", {}],
  ])(
    "pr-number-step.sh names no pull request on %s, and says why in one notice",
    async (_, event) => {
      const result = await step("pr-number-step.sh", {
        ...event,
        PR_INPUT: "",
        EVENT_PR: "",
        MARKDOWN_PATH: "/w/.aburi/diff.md",
      })

      expect(result.status).toBe(0)
      expect(result.outputs).toEqual({ number: "" })
      expect(result.stderr).toMatch(/^::notice::[^\n]+\n$/)
      expect(result.stderr).not.toContain("  ")
      for (const named of ["pr-number", "comment: false", "/w/.aburi/diff.md"]) {
        expect(result.stderr).toContain(named)
      }
    },
  )
})
