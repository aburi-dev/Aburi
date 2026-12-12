import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { resolve } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { assertRunnable, bench, cliEntry, progressLine } from "../checkout.mjs"

describe("assertRunnable", () => {
  it("names a baseline checkout whose CLI was never built", () => {
    const baseline = resolve(tmpdir(), "aburi-bench-unbuilt-checkout")
    expect(() => assertRunnable(resolve(tmpdir(), "aburi-bench-work"), baseline)).toThrow(
      `${cliEntry(baseline)} is missing. Run \`pnpm build\` in ${baseline} first.`,
    )
  })
})

// Stand-ins for the CLI's entry, each ending its process its own way.
const CLIS = {
  clean: "export async function runCli() { return 0 }",
  throwing: 'export async function runCli() { throw new Error("boom") }',
  crashingAfter:
    "export async function runCli() { setTimeout(() => process.exit(7), 20); return 0 }",
  hangingAfter: "export async function runCli() { setInterval(() => {}, 1000); return 0 }",
  hangingBefore:
    "export function runCli() { setInterval(() => {}, 1000); return new Promise(() => {}) }",
}

describe("bench", () => {
  let dir
  beforeAll(async () => {
    dir = await mkdtemp(resolve(tmpdir(), "aburi-bench-"))
    for (const [name, source] of Object.entries(CLIS)) {
      await writeFile(resolve(dir, `${name}.mjs`), `${source}\n`)
    }
  })
  afterAll(() => rm(dir, { recursive: true, force: true }))

  // Long enough for a loaded runner to start Node and write the line before it ends.
  const benchOf = (name) => bench(resolve(dir, `${name}.mjs`), dir, [], 5000)

  it("measures a command that exits as it says it did", async () => {
    const measurement = await benchOf("clean")
    expect(measurement).toMatchObject({ exitCode: 0, signal: null })
    expect(measurement.wallMs).toBeGreaterThan(0)
    expect(measurement.failure).toBeUndefined()
    expect(measurement.thrown).toBeUndefined()
  })

  it("keeps the error a command threw apart from why the harness ended it", async () => {
    const measurement = await benchOf("throwing")
    expect(measurement.exitCode).toBe(1)
    expect(measurement.thrown).toMatch(/Error: boom/)
    expect(measurement.failure).toBeUndefined()
  })

  it.each([
    ["exits otherwise", "crashingAfter", { exitCode: 7 }],
    [
      "hangs",
      "hangingAfter",
      { exitCode: null, failure: "timed out after 5000 ms, after its measurement line" },
    ],
  ])(
    "takes the process's own end for a command that %s after its measurement line",
    async (_, name, end) => {
      const measurement = await benchOf(name)
      expect(measurement.wallMs).toBeGreaterThan(0)
      expect(measurement).toMatchObject(end)
    },
  )

  it("says a command that never wrote its measurement line was killed for its time", async () => {
    expect(await benchOf("hangingBefore")).toMatchObject({
      wallMs: null,
      exitCode: null,
      failure: "timed out after 5000 ms",
    })
  })
})

describe("progressLine", () => {
  it.each([
    [{ wallMs: 1234.4, maxRssKb: 2048, exitCode: 0 }, "scan 1234 ms · 2 MiB (exit 0)"],
    [
      {
        wallMs: 1234.4,
        maxRssKb: 2048,
        exitCode: null,
        failure: "killed by SIGKILL, after its measurement line",
      },
      "scan 1234 ms · 2 MiB (killed by SIGKILL, after its measurement line)",
    ],
    [
      { wallMs: null, maxRssKb: null, exitCode: null, failure: "timed out after 5 ms" },
      "scan: no measurement (timed out after 5 ms)",
    ],
  ])("reads %j", (measurement, line) => {
    expect(progressLine("scan", measurement)).toBe(line)
  })
})
