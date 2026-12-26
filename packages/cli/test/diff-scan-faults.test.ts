import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import {
  commitAll,
  git,
  makeIR,
  makeSymbol,
  recordingLogger,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { EXIT, formatFailOnMessage, IR_JSON_FILENAME, runDiff, runScan } from "../src"
import { capturedLog } from "./run-cli"
import { writeStubRepository, writeStubWorkspace } from "./stub-language"
import { writeFileAt, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("diff-scan-faults")
const logged = capturedLog()

const PARTLY_READ_WARN =
  "1 file(s) hold parse errors and are not known to be the same in both revisions, so a change in what the parser could not read can be missing from this diff; see partlyRead[] in diff.json: warn.stub."

async function diffRevisions(
  files: { base: readonly string[]; head: readonly string[] },
  options: { refSpec?: string; failOn?: string; config?: Record<string, unknown> } = {},
) {
  await writeStubRepository(workspace.root, files, options.config)
  const log = recordingLogger()
  const report = await runDiff({
    cwd: workspace.root,
    log: logged.write,
    refSpec: options.refSpec ?? "main..HEAD",
    outputDir: resolve(workspace.root, "out"),
    warn: log.warn,
    ...(options.failOn === undefined ? {} : { failOn: options.failOn }),
  })
  return { report, warnings: log.warnings, said: log.warnings.join("\n") }
}

describe("aburi diff — the two scans it ran", () => {
  it.each<[string, (root: string) => Promise<void>, string, string]>([
    [
      "names the commit checked out, as the working tree",
      async (root) => {
        await git(["tag", "v1.1.0"], root)
      },
      "main",
      "head (working tree)",
    ],
    [
      "names another commit, by its ref",
      async (root) => {
        await commitAll(root, "head")
        await git(["tag", "v1.1.0"], root)
        await git(["checkout", "-q", "HEAD~1"], root)
      },
      "HEAD",
      'head ref "v1.1.0"',
    ],
  ])("labels each side when the head %s", async (_, tagTheHead, base, head) => {
    await writeStubRepository(workspace.root, {
      base: ["bad.stub", "ok.stub"],
      head: ["warn.stub", "ok.stub"],
    })
    await tagTheHead(workspace.root)
    const log = recordingLogger()

    await runDiff({
      cwd: workspace.root,
      log: logged.write,
      refSpec: `${base}..v1.1.0`,
      outputDir: resolve(workspace.root, "out"),
      warn: log.warn,
    })

    expect(log.warnings).toContain(
      `⚠ base ref "${base}": 1 file(s) could not be parsed and were left out of the IR.`,
    )
    expect(log.warnings).toContain(`⚠ ${head}: 1 file(s) had recoverable parse errors.`)
    expect(log.warnings).toContain("    warn.stub: 2:1 — stray token")
  })

  it.each([
    {
      base: "bad.stub",
      exitCode: EXIT.SUCCESS,
      faultedScans: [],
      baseLine: '⚠ base ref "main": 1 file(s) could not be parsed and were left out of the IR.',
    },
    {
      base: "boom.stub",
      exitCode: EXIT.GATE,
      faultedScans: ["base"],
      baseLine:
        '⚠ base ref "main": extraction-failed (1) — a plugin threw while extracting, its Symbols could not enter the Document, or the parser worker extracting it ended. This is the reason the run does not exit clean.',
    },
  ])(
    "says each pluginOptions line, for a key that names no loaded plugin or a frameworkHints entry's plugin, once and unlabelled, and exits as it would without the keys, when the base holds $base",
    async ({ base, exitCode, faultedScans, baseLine }) => {
      const { report, warnings } = await diffRevisions(
        { base: [base, "ok.stub"], head: ["ok.stub"] },
        {
          config: {
            frameworkHints: [{ name: "acme", decorators: {} }],
            pluginOptions: { "effects-prsima": {}, "lang-stub": {}, "hint-acme": {} },
          },
        },
      )

      expect(report.exitCode).toBe(exitCode)
      expect(report.faultedScans).toEqual(faultedScans)
      expect(warnings.filter((line) => line.includes("pluginOptions"))).toEqual([
        '⚠ pluginOptions["effects-prsima"] names no loaded plugin (loaded: lang-stub, hint-acme).',
        '⚠ pluginOptions["hint-acme"] names the plugin built from the frameworkHints entry "acme", which takes no options; write its rules in that entry.',
      ])
      expect(warnings).toContain(baseLine)
    },
  )

  it("gates on a plugin fault at either side and names which, with no clause triggered", async () => {
    const { report, warnings } = await diffRevisions({
      base: ["boom.stub", "ok.stub"],
      head: ["ok.stub"],
    })
    expect(report.faultedScans).toEqual(["base"])
    expect(report.triggered).toBeNull()
    expect(report.exitCode).toBe(EXIT.GATE)
    expect(warnings).toContain(
      "⚠ base: extraction withdrew 1 file(s). This run exits 3 even though " +
        "the diff was written. Fix it, or the comparison is against a workspace one side could not read.",
    )
  })

  it("keeps the clause alongside the fault, so neither hides the other", async () => {
    const { report, warnings } = await diffRevisions(
      { base: ["boom.stub", "ok.stub", "extra.stub"], head: ["ok.stub"] },
      { failOn: "removed" },
    )
    expect(report.faultedScans).toEqual(["base"])
    expect(report.exitCode).toBe(EXIT.GATE)
    expect(warnings).toContain(
      '⚠ base ref "main": extraction-failed (1) — a plugin threw while extracting, its Symbols could not enter the Document, or the parser worker extracting it ended. This is the reason the run does not exit clean.',
    )
    expect(report.triggered).not.toBeNull()
    if (report.triggered !== null)
      expect(formatFailOnMessage(report.triggered)).toContain("removed")
  })

  it("earns the fault clause for a duplicate Symbol id without claiming an exception", async () => {
    const { report, said } = await diffRevisions({
      base: ["ok.stub"],
      head: ["ok.stub", "twin.stub"],
    })
    expect(report.exitCode).toBe(EXIT.GATE)
    expect(report.faultedScans).toEqual(["head"])
    expect(said).toContain("head: extraction withdrew 1 file(s)")
    expect(said).not.toContain("exception")
  })

  it("says a change can be missing when a file that differs parsed with recoverable errors", async () => {
    const { report, warnings } = await diffRevisions({
      base: ["ok.stub"],
      head: ["warn.stub", "ok.stub"],
    })
    expect(warnings).toEqual([
      "⚠ head (working tree): 1 file(s) had recoverable parse errors.",
      "    warn.stub: 2:1 — stray token",
      `⚠ ${PARTLY_READ_WARN}`,
    ])
    expect(await readFile(report.diffMdPath ?? "", "utf8")).toContain(
      "- `warn.stub` — 1 parse error at L2",
    )
    expect(JSON.parse(await readFile(report.diffJsonPath ?? "", "utf8")).partlyRead).toEqual([
      { path: "warn.stub", base: null, head: { errorCount: 1, firstErrorLine: 2 } },
    ])
  })

  it("leaves a file both sides read from the same text to each scan's own line", async () => {
    const { warnings } = await diffRevisions({
      base: ["warn.stub", "ok.stub"],
      head: ["warn.stub", "ok.stub"],
    })
    expect(warnings).toEqual([
      '⚠ base ref "main": 1 file(s) had recoverable parse errors.',
      "    warn.stub: 2:1 — stray token",
      "⚠ head (working tree): 1 file(s) had recoverable parse errors.",
      "    warn.stub: 2:1 — stray token",
    ])
  })

  it("keeps each scan's report and the skipped-by-both line when a file is lost on both sides", async () => {
    const { warnings, said } = await diffRevisions({
      base: ["bad.stub", "ok.stub"],
      head: ["bad.stub", "ok.stub"],
    })
    expect(warnings.filter((m) => m.includes("contributed no Symbols"))).toHaveLength(2)
    expect(warnings.filter((m) => m.includes("skipped by both scans"))).toHaveLength(1)
    expect(said).not.toContain("recoverable parse errors")
    expect(said).not.toContain("exits 3")
  })
})

describe("aburi diff — why each faulted scan did not exit clean", () => {
  it.each([
    [
      "names coverage as the cause",
      ["bad.stub"],
      ["ok.stub"],
      "⚠ base: none of the 1 file(s) it found parsed.",
    ],
    [
      "says each faulted side's own cause",
      ["boom.stub", "ok.stub"],
      ["bad.stub", "zz-bad.stub"],
      "⚠ base: extraction withdrew 1 file(s); head: none of the 2 file(s) it found parsed.",
    ],
    [
      "names both sides when both faulted the same way",
      ["boom.stub", "ok.stub"],
      ["boom.stub", "ok.stub"],
      "⚠ base: extraction withdrew 1 file(s); head: extraction withdrew 1 file(s).",
    ],
  ])("%s", async (_, base, head, line) => {
    const { report, said } = await diffRevisions({ base, head })
    expect(report.exitCode).toBe(EXIT.GATE)
    expect(said).toContain(line)
    expect(said).not.toContain("did not exit clean")
  })

  it.skipIf(process.platform === "win32").each([
    [
      "yields to a plugin exception",
      ["ok.stub", "boom.stub", "weird\\name.stub"],
      "base: extraction withdrew 1 file(s).",
      "base: 1 file(s) have names",
    ],
    [
      "trails a coverage fault it did not cause",
      ["bad.stub", "weird\\name.stub"],
      "base: none of the 1 file(s) it found parsed (and 1 more have names no Document path can spell).",
      "",
    ],
    [
      "outranks the coverage fault it caused by taking the whole candidate set",
      ["weird\\name.stub"],
      "base: 1 file(s) have names no Document path can spell.",
      "discovered no file to read",
    ],
    [
      "reddens the diff on its own",
      ["ok.stub", "weird\\name.stub"],
      "base: 1 file(s) have names no Document path can spell.",
      "did not exit clean",
    ],
  ])("a name no Document path can spell %s", async (_, base, line, absent) => {
    const { report, said } = await diffRevisions({ base, head: ["ok.stub"] })
    expect(report.faultedScans).toEqual(["base"])
    expect(report.exitCode).toBe(EXIT.GATE)
    expect(said).toContain(line)
    if (absent !== "") expect(said).not.toContain(absent)
  })

  it.skipIf(process.platform === "win32")(
    "names a workspace package no Document path can spell, which reddens the diff on its own",
    async () => {
      await writeStubRepository(workspace.root, { base: ["ok.stub"], head: ["ok.stub"] })
      await writeFileAt(workspace.root, "pnpm-workspace.yaml", 'packages:\n  - "*"\n')
      await writeFileAt(workspace.root, "a:pkg/package.json", JSON.stringify({ name: "odd" }))
      const log = recordingLogger()

      const report = await runDiff({
        cwd: workspace.root,
        log: logged.write,
        refSpec: "main..HEAD",
        outputDir: resolve(workspace.root, "out"),
        warn: log.warn,
      })

      expect(report.faultedScans).toEqual(["head"])
      expect(report.exitCode).toBe(EXIT.GATE)
      expect(log.warnings).toContain(
        "⚠ head: 1 workspace package(s) sit in directories no Document path can spell. This run exits 3 even though the diff was written. Fix it, or the comparison is against a workspace one side could not read.",
      )
    },
  )
})

describe("aburi diff --base/--head — faults the documents remember", () => {
  async function scanInto(directory: string, files: readonly string[]): Promise<string> {
    await writeStubWorkspace(directory, files)
    const outputDir = resolve(directory, "out")
    await runScan({ cwd: directory, log: logged.write, outputDir, format: "json" })
    return resolve(outputDir, IR_JSON_FILENAME)
  }

  async function diffFiles(base: string, head: string) {
    const log = recordingLogger()
    const report = await runDiff({
      cwd: workspace.root,
      log: logged.write,
      base,
      head,
      outputDir: resolve(workspace.root, "diff-out"),
      warn: log.warn,
    })
    return { report, said: log.warnings.join("\n") }
  }

  it("names a withdrawal on both sides without gating on someone else's run", async () => {
    const ir = await scanInto(workspace.root, ["boom.stub", "ok.stub"])
    const { report, said } = await diffFiles(ir, ir)
    expect(report.faultedScans).toBeNull()
    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(said).toContain("base IR records 1 file(s) withdrawn during extraction: boom.stub")
    expect(said).toContain("head IR records 1 file(s) withdrawn during extraction: boom.stub")
    expect(said).not.toContain("recoverable parse errors")
  })

  it("names a file one document records as read in part, which no scan's line does here", async () => {
    const base = await scanInto(resolve(workspace.root, "base"), ["ok.stub"])
    const head = await scanInto(resolve(workspace.root, "head"), ["ok.stub", "warn.stub"])

    expect((await diffFiles(base, head)).said).toContain(PARTLY_READ_WARN)
    expect((await diffFiles(head, head)).said).not.toContain("parse errors")
  })

  it("attributes a recorded withdrawal to the document that holds it", async () => {
    const base = await scanInto(resolve(workspace.root, "base"), ["boom.stub", "ok.stub"])
    const head = await scanInto(resolve(workspace.root, "head"), ["ok.stub"])
    const { said } = await diffFiles(base, head)
    expect(said).toContain("base IR records 1 file(s) withdrawn during extraction")
    expect(said).not.toContain("head IR records")
  })

  it("stays quiet about documents no plugin threw on", async () => {
    const ir = await scanInto(workspace.root, ["bad.stub", "ok.stub"])
    const { report, said } = await diffFiles(ir, ir)
    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(said).not.toContain("withdrawn during extraction")
    expect(said).not.toContain("effect-plugin throw")
  })

  it("names the effect-plugin throws the head recorded, without gating", async () => {
    const symbol = makeSymbol({ id: "ts:src/a.ts#save", name: "save" })
    const base = makeIR({ symbols: [symbol] })
    const head = makeIR({ symbols: [symbol] })
    head.stats.effectClassifyFailures = [
      { plugin: "effects-buggy", symbolId: "ts:src/a.ts#save", target: "db.insert", line: 4 },
    ]
    const paths = await writeIRs(workspace.root, base, head)

    const { report, said } = await diffFiles(paths.base, paths.head)

    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(said).toContain(
      "⚠ head IR records 1 effect-plugin throw(s) or non-object answer(s), each read as the plugin's null: effects-buggy on db.insert in ts:src/a.ts#save, line 4. An effect such a plugin would have found can be missing from this diff.",
    )
    expect(said).not.toContain("base IR records")
  })
})
