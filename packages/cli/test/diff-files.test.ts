import { readdir, readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { errorFrom, makeSymbol, useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_OUTPUT_DIRNAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  EVERY_CHANGE,
  EXIT,
  FailOnParseError,
  runDiff,
} from "../src"
import { pathExists } from "../src/fs-probe"
import { diffDocuments, documentWith, documentWithCensus } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { defaultOutput, filesUnder, writeEarlierReports, writeIRs } from "./workspace"

const workspace = useScratchWorkspace("diff-files")

const EMPTY = documentWith({ symbols: [] })
const FOO = makeSymbol({ id: "ts:src/a.ts#Foo", name: "Foo" })
const ADDED_FOO = documentWith({ symbols: [FOO] })

describe("aburi diff --base/--head", () => {
  it("diffs two IR files and writes diff.json and diff.md", async () => {
    const { report } = await diffDocuments(workspace.root, EMPTY, ADDED_FOO)

    expect(report.exitCode).toBe(EXIT.SUCCESS)
    expect(report.summaryLine).toBe("+1 -0 ~0 ↔0 ⤴0")
    expect(report.diffJsonPath).toBe(defaultOutput(workspace.root, DIFF_JSON_FILENAME))
    expect(report.diffMdPath).toBe(defaultOutput(workspace.root, DIFF_MD_FILENAME))
    expect(await readFile(report.diffJsonPath ?? "", "utf8")).toMatch(/"added"\s*:\s*1/)
    expect(await readFile(report.diffMdPath ?? "", "utf8")).toContain("Added")
  })

  it("trips --fail-on and exits 3", async () => {
    const { report } = await diffDocuments(workspace.root, EMPTY, ADDED_FOO, { failOn: "added" })

    expect(report.exitCode).toBe(EXIT.GATE)
    expect(report.triggered).toMatchObject({
      clause: { token: "added", threshold: null },
      observed: 1,
      symbols: ["ts:src/a.ts#Foo"],
      publicNames: [],
      modules: [],
      scope: EVERY_CHANGE,
    })
  })

  it.each([[[]], [""]])(
    "refuses --fail-on %j, a gate with no clause, before it removes an earlier report",
    async (failOn) => {
      const earlier = await writeEarlierReports(workspace.root, [DEFAULT_OUTPUT_DIRNAME])

      const error = await errorFrom(FailOnParseError, () =>
        runDiff({ cwd: workspace.root, base: "missing.json", head: "also.json", failOn }),
      )

      expect(error.message).toBe(
        '--fail-on value "" is invalid: expected at least one clause; an empty --fail-on value would silently disable the CI gate.',
      )
      expect(await filesUnder(workspace.root)).toEqual(earlier)
    },
  )

  it("names the tripped clause on stderr from the command line", async () => {
    const { base, head } = await writeIRs(workspace.root, EMPTY, ADDED_FOO)

    const { code, stderr } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      base,
      "--head",
      head,
      "--fail-on",
      "added",
    ])

    expect(code).toBe(EXIT.GATE)
    expect(stderr).toContain("--fail-on added tripped (observed: 1 added)")
  })

  it("leaves no earlier report behind when the run stops before it writes one", async () => {
    const { paths, report } = await diffDocuments(workspace.root, EMPTY, EMPTY)
    expect(await pathExists(report.diffMdPath ?? "")).toBe(true)

    const missing = resolve(workspace.root, "missing.json")
    await expect(runDiff({ cwd: workspace.root, base: paths.base, head: missing })).rejects.toThrow(
      `Failed to read IR file "${missing}"`,
    )
    expect(await pathExists(defaultOutput(workspace.root, DIFF_MD_FILENAME))).toBe(false)
    expect(await pathExists(defaultOutput(workspace.root, DIFF_JSON_FILENAME))).toBe(false)
  })

  it.each([
    ["md", [DIFF_MD_FILENAME]],
    ["json", [DIFF_JSON_FILENAME]],
  ] as const)(
    "leaves only what --format %s writes of an earlier capped report, beside the caller's own file",
    async (format, written) => {
      await workspace.writeSource(`${DEFAULT_OUTPUT_DIRNAME}/notes.md`, "# Notes\n")
      const { report: capped } = await diffDocuments(workspace.root, EMPTY, ADDED_FOO, {
        maxBytes: 10,
      })
      expect(await pathExists(capped.diffFullMdPath ?? "")).toBe(true)

      await diffDocuments(workspace.root, EMPTY, ADDED_FOO, { format })

      expect((await readdir(defaultOutput(workspace.root))).sort()).toEqual(
        [...written, "notes.md"].sort(),
      )
    },
  )
})

describe("aburi diff — the head's call-resolution census", () => {
  it.each([
    [
      {
        totalCalls: 3,
        resolvedCalls: 0,
        unresolved: { localScope: 0, external: 1, dynamic: 2, ambiguous: 0, noMatch: 0 },
      },
      "calls 3 · resolved 0 · unresolved 3 (external 1 · dynamic 2)",
    ],
    [
      {
        totalCalls: 0,
        resolvedCalls: 0,
        unresolved: { localScope: 0, external: 0, dynamic: 0, ambiguous: 0, noMatch: 0 },
      },
      "calls 0 · resolved 0 · unresolved 0",
    ],
  ])("renders %j", async (census, line) => {
    const { report } = await diffDocuments(
      workspace.root,
      EMPTY,
      documentWithCensus({ symbols: [FOO] }, census),
    )
    expect(report.callResolutionLine).toBe(line)
  })

  it("prints the line right after the summary", async () => {
    const head = documentWithCensus(
      { symbols: [FOO] },
      {
        totalCalls: 1,
        resolvedCalls: 0,
        unresolved: { localScope: 0, external: 0, dynamic: 0, ambiguous: 1, noMatch: 0 },
      },
    )
    const paths = await writeIRs(workspace.root, EMPTY, head)

    const { stdout } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      paths.base,
      "--head",
      paths.head,
    ])

    expect(stdout.split("\n").slice(0, 2)).toEqual([
      "+1 -0 ~0 ↔0 ⤴0",
      "calls 1 · resolved 0 · unresolved 1 (ambiguous 1)",
    ])
  })

  it("is unavailable for a head IR written before the census existed, and says why on stderr", async () => {
    const { report, said } = await diffDocuments(workspace.root, EMPTY, ADDED_FOO)
    expect(report.callResolutionLine).toBeNull()
    expect(said).toContain("head IR has no stats.callResolution")
  })

  it("prints nothing but the summary when the census is unavailable", async () => {
    const paths = await writeIRs(workspace.root, EMPTY, ADDED_FOO)

    const { stdout, stderr } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      paths.base,
      "--head",
      paths.head,
      "--format",
      "json",
    ])

    expect(stdout).toBe("+1 -0 ~0 ↔0 ⤴0\n")
    expect(stderr).toContain("no stats.callResolution")
  })
})

describe("aburi diff --base/--head over IRs made with different plugins", () => {
  const TS = {
    name: "lang-typescript",
    type: "lang",
    version: "0.6.0",
    grammarRevision: "tree-sitter-typescript@0.23.2",
  } as const
  const PRISMA = {
    name: "effects-prisma",
    type: "effects",
    version: "0.6.0",
    grammarRevision: null,
  } as const
  const madeWith = (document: IR, ...plugins: IR["generator"]["plugins"]): IR => ({
    ...document,
    generator: { ...document.generator, plugins },
  })
  const pluginLines = (said: string) =>
    said.split("\n").filter((line) => line.includes("different plugins"))
  const regrammared = (names: string) =>
    `Every Symbol parsed by ${names} can be listed under Other code changes for the other grammar alone. `

  it.each([
    [
      "a plugin only the base loaded",
      [TS, PRISMA],
      [TS],
      "effects-prisma 0.6.0 (effects) only in base",
      false,
    ],
    [
      "a plugin only the head loaded",
      [TS],
      [TS, PRISMA],
      "effects-prisma 0.6.0 (effects) only in head",
      false,
    ],
    [
      "another version of one plugin",
      [TS],
      [{ ...TS, version: "0.7.0" }],
      "lang-typescript version 0.6.0 → 0.7.0",
      false,
    ],
    [
      "another grammar of one plugin, at the same version",
      [TS],
      [{ ...TS, grammarRevision: "tree-sitter-typescript@0.24.0" }],
      "lang-typescript grammar tree-sitter-typescript@0.23.2 → tree-sitter-typescript@0.24.0",
      true,
    ],
    [
      "another version and grammar of one plugin",
      [TS],
      [{ ...TS, version: "0.7.0", grammarRevision: "tree-sitter-typescript@0.24.0" }],
      "lang-typescript version 0.6.0 → 0.7.0, grammar tree-sitter-typescript@0.23.2 → tree-sitter-typescript@0.24.0",
      true,
    ],
  ])(
    "names %s once, and diffs as it would without it",
    async (_, base, head, difference, grammarChanged) => {
      const gate = { failOn: "added" }
      const differing = await diffDocuments(
        workspace.root,
        madeWith(EMPTY, ...base),
        madeWith(ADDED_FOO, ...head),
        gate,
      )
      const differingJson = await readFile(differing.report.diffJsonPath ?? "", "utf8")
      const equal = await diffDocuments(
        workspace.root,
        madeWith(EMPTY, ...head),
        madeWith(ADDED_FOO, ...head),
        gate,
      )

      expect(equal.report).toMatchObject({ summaryLine: "+1 -0 ~0 ↔0 ⤴0", exitCode: EXIT.GATE })
      expect(pluginLines(equal.said)).toEqual([])
      expect(differing.report).toMatchObject({
        summaryLine: equal.report.summaryLine,
        exitCode: equal.report.exitCode,
      })
      expect(differingJson).toBe(await readFile(equal.report.diffJsonPath ?? "", "utf8"))
      expect(pluginLines(differing.said)).toEqual([
        `⚠ The base and head IRs were made with different plugins: ${difference}. ` +
          "A Symbol whose effects, kind or role a plugin decides can be reported as changed for that alone. " +
          (grammarChanged ? regrammared("lang-typescript") : "") +
          "Rescan both sides with one plugin set, or diff the two revisions (`aburi diff <base>..<head>`), which scans both with the head's plugins.",
      ])
    },
  )

  const MYLANG = {
    name: "lang-mylang",
    type: "lang",
    version: "0.1.0",
    grammarRevision: "tree-sitter-mylang@0.21.0",
  } as const

  it.each<[string, IR["generator"]["plugins"], IR["generator"]["plugins"], string | null]>([
    [
      "one plugin's grammar beside another plugin's absence",
      [TS, PRISMA],
      [{ ...TS, grammarRevision: "tree-sitter-typescript@0.24.0" }],
      "lang-typescript",
    ],
    [
      "the grammars of two plugins",
      [TS, MYLANG],
      [
        { ...TS, grammarRevision: "tree-sitter-typescript@0.24.0" },
        { ...MYLANG, grammarRevision: "tree-sitter-mylang@0.22.0" },
      ],
      "lang-mylang or lang-typescript",
    ],
    [
      "a plugin that parses on one side and is another type on the other",
      [TS],
      [{ ...TS, type: "effects", grammarRevision: null }],
      null,
    ],
  ])("over %s, says which plugins parse under another grammar", async (_, base, head, names) => {
    const { said } = await diffDocuments(
      workspace.root,
      madeWith(EMPTY, ...base),
      madeWith(EMPTY, ...head),
    )

    const [line = ""] = pluginLines(said)
    const sentences = (line.match(/[^.]*the other grammar alone[^.]*\./g) ?? []).map((s) =>
      s.trim(),
    )
    expect(sentences).toEqual(names === null ? [] : [regrammared(names).trim()])
  })

  it("lists every difference in one line, by plugin name", async () => {
    const NEST = {
      name: "framework-nestjs",
      type: "framework",
      version: "0.6.0",
      grammarRevision: null,
    } as const
    const { said } = await diffDocuments(
      workspace.root,
      madeWith(EMPTY, TS, PRISMA),
      madeWith(EMPTY, { ...TS, version: "0.7.0" }, NEST),
    )

    expect(pluginLines(said)).toHaveLength(1)
    expect(pluginLines(said)[0]).toContain(
      "effects-prisma 0.6.0 (effects) only in base; framework-nestjs 0.6.0 (framework) only in head; lang-typescript version 0.6.0 → 0.7.0.",
    )
  })

  it("says nothing when both list the same plugins, in any order", async () => {
    const { said } = await diffDocuments(
      workspace.root,
      madeWith(EMPTY, TS, PRISMA),
      madeWith(EMPTY, PRISMA, TS),
    )

    expect(pluginLines(said)).toEqual([])
  })

  it("writes the line to stderr and none of it to stdout", async () => {
    const { base, head } = await writeIRs(
      workspace.root,
      madeWith(EMPTY, TS, PRISMA),
      madeWith(EMPTY, TS),
    )

    const { code, stdout, stderr } = await runCliIn(workspace.root, [
      "diff",
      "--base",
      base,
      "--head",
      head,
    ])

    expect(code).toBe(EXIT.SUCCESS)
    expect(pluginLines(stderr)).toHaveLength(1)
    expect(stdout).not.toContain("different plugins")
  })
})
