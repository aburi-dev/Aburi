import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { runScript } from "./fixtures/scripts"

const scratch = useScratchWorkspace("resolve-source-url")

/** A CLI runner (`node <script>`) whose `diff --help` runs `body`. */
async function fakeCli(body: string): Promise<string[]> {
  await scratch.writeSource("cli.mjs", body)
  return [process.execPath, join(scratch.root, "cli.mjs")]
}

function currentCli(): Promise<string[]> {
  return fakeCli(
    `process.stdout.write("Usage: aburi diff\\n  --max-bytes <n>\\n  --source-url <template>\\n")\n`,
  )
}

const GITHUB = {
  SOURCE_LINKS: "true",
  FORMAT: "both",
  SERVER_URL: "https://github.com",
  REPOSITORY: "acme/shop",
}

function run(env: Record<string, string>, runner: readonly string[] = []) {
  return runScript("resolve-source-url.mjs", { env, args: runner })
}

describe("resolve-source-url.mjs", () => {
  it("links to this repository's file at each side's commit, once the CLI says it can", async () => {
    expect(await run(GITHUB, await currentCli())).toEqual({
      status: 0,
      stdout: "https://github.com/acme/shop/blob/{commit}/{path}#L{line}",
      stderr: "",
    })
  })

  it("links to the server the workflow runs on", async () => {
    const result = await run(
      { ...GITHUB, SERVER_URL: "https://git.example.test/" },
      await currentCli(),
    )
    expect(result.stdout).toBe("https://git.example.test/acme/shop/blob/{commit}/{path}#L{line}")
  })

  it.each([
    ["`source-links: false`", { SOURCE_LINKS: "false" }],
    ["`format: json`, which writes no Markdown", { FORMAT: "json" }],
  ])("asks nothing of the CLI and links nothing under %s", async (_, inputs) => {
    expect(await run({ ...GITHUB, ...inputs }, await currentCli())).toEqual({
      status: 0,
      stdout: "",
      stderr: "",
    })
  })

  it.each([
    [
      "a CLI with no --source-url",
      () => fakeCli(`process.stdout.write("Usage: aburi diff\\n  --max-bytes <n>\\n")\n`),
    ],
    ["a CLI that cannot answer", () => fakeCli("process.exitCode = 1\n")],
  ])("links nothing, and fails nothing, for %s", async (_, cli) => {
    expect(await run(GITHUB, await cli())).toEqual({ status: 0, stdout: "", stderr: "" })
  })
})
