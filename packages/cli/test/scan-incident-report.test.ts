import { resolve } from "node:path"
import type {
  IgnoredPublicApiReason,
  SkippedFile,
  UnnameableRoot,
  UnrepresentableFile,
} from "@aburi/core"
import { makeComponentId, makeLanguageId } from "@aburi/core"
import type { LspEnrichmentStats } from "@aburi/types"
import { describe, expect, it } from "vitest"
import type { ScanReport } from "../src"
import { incidentLinesFrom } from "./scan-report"

const NO_HINTS_REJECTED = {
  unparseableHover: 0,
  ownerClassNotFound: 0,
  memberNotFound: 0,
  kindMismatch: 0,
  targetDropped: 0,
}

function lsp(overrides: Partial<LspEnrichmentStats>): LspEnrichmentStats {
  return {
    enabled: true,
    filesEnriched: 10,
    filesFellBack: 0,
    languagesDisabled: [],
    requestsIssued: 10,
    requestsTimedOut: 0,
    requestsFailed: 0,
    ...overrides,
  }
}

function skippedFiles(
  count: number,
  reason: SkippedFile["reason"],
  path: (i: number) => string,
): ScanReport["skipped"] {
  return Array.from({ length: count }, (_, i) => ({ path: path(i), reason, detail: "detail" }))
}

function unspellable(fsPath: string, unnameablePrefix: string): UnrepresentableFile {
  return { fsPath, reason: "unspellable-name", unnameablePrefix }
}

function driveShaped(fsPath: string, unnameablePrefix: string): UnrepresentableFile {
  return { fsPath, reason: "drive-shaped-name", unnameablePrefix }
}

describe("reportScanIncidents — what a scan with nothing to report says", () => {
  it("says nothing", () => {
    expect(incidentLinesFrom({ totalFiles: 3, parsedFiles: 3 })).toEqual([])
  })
})

describe("reportScanIncidents — the files that contributed no Symbols", () => {
  it("names every reason's files in the reason enum's order, with the detail the core wrote", () => {
    const lines = incidentLinesFrom({
      skipped: [
        { path: "src/route.ts", reason: "extraction-failed", detail: "plugin exploded" },
        { path: "src/x.weird", reason: "unroutable", detail: "no plugin claims it" },
        { path: "src/slow.ts", reason: "parse-timeout", detail: "ran past parseTimeoutMs" },
        { path: "vendor/bundle.js", reason: "over-size", detail: "2100000 > 1048576" },
        { path: "src/broken.ts", reason: "parse-failed", detail: "unexpected token at 3:7" },
        { path: "src/vanished.ts", reason: "unreadable", detail: "ENOENT" },
      ],
    })
    expect(lines[0]).toBe(
      "⚠ 6 file(s) contributed no Symbols: over-size=1, unreadable=1, unroutable=1, parse-failed=1, parse-timeout=1, extraction-failed=1",
    )
    expect(lines.filter((l) => l.startsWith("    "))).toEqual([
      "    vendor/bundle.js: 2100000 > 1048576",
      "    src/vanished.ts: ENOENT",
      "    src/x.weird: no plugin claims it",
      "    src/broken.ts: unexpected token at 3:7",
      "    src/slow.ts: ran past parseTimeoutMs",
      "    src/route.ts: plugin exploded",
    ])
  })

  it.each<[SkippedFile["reason"], string[], string[]]>([
    ["over-size", ["maxFileSizeBytes"], []],
    ["parse-timeout", ["parseTimeoutMs", "re-run", "Machine-dependent"], []],
    ["unreadable", ["re-run", "ends the run", "stopped being files"], ["permission"]],
    ["unroutable", ["plugin set", "renaming that segment"], []],
    ["parse-failed", ["refused", "Deterministic"], []],
    ["extraction-failed", ["threw"], []],
  ])("advises on %s with %j", (reason, says, doesNotSay) => {
    const group = incidentLinesFrom({ skipped: [{ path: "f", reason }] }).find((line) =>
      line.startsWith(`⚠ ${reason} (1) — `),
    )
    for (const fragment of says) expect(group).toContain(fragment)
    for (const fragment of doesNotSay) expect(group).not.toContain(fragment)
  })

  it.each([undefined, ""])(
    "lists a file whose detail is %j without a dangling separator",
    (detail) => {
      const lines = incidentLinesFrom({
        skipped: [
          detail === undefined
            ? { path: "src/quiet.ts", reason: "over-size" }
            : { path: "src/quiet.ts", reason: "over-size", detail },
        ],
      })
      expect(lines.at(-1)).toBe("    src/quiet.ts")
    },
  )

  it("caps each reason's listing at ten, and leaves the tail unlabelled with the rest of it", () => {
    const skipped = skippedFiles(12, "extraction-failed", (i) => `src/f${i}.ts`)
    const lines = incidentLinesFrom({ skipped }, 'base ref "main"')
    expect(lines[0]).toBe(
      '⚠ base ref "main": 12 file(s) contributed no Symbols: extraction-failed=12',
    )
    expect(lines[1]).toContain('⚠ base ref "main": extraction-failed (12) — ')
    expect(lines.slice(2)).toEqual([
      ...skipped.slice(0, 10).map((s) => `    ${s.path}: detail`),
      "    …and 2 more",
    ])
  })

  it("says nothing about a tail when the cap is met exactly", () => {
    const lines = incidentLinesFrom({
      skipped: skippedFiles(10, "over-size", (i) => `vendor/big${i}.js`),
    })
    expect(lines.filter((l) => l.startsWith("    "))).toHaveLength(10)
    expect(lines.some((l) => l.startsWith("    …and"))).toBe(false)
  })

  it("gives each reason its own ten, so a flood cannot hide the one that gates", () => {
    const lines = incidentLinesFrom({
      skipped: [
        ...skippedFiles(11, "over-size", (i) => `vendor/big${i}.js`),
        { path: "src/route.ts", reason: "extraction-failed", detail: "boom" },
      ],
    })
    expect(lines).toContain("    …and 1 more")
    expect(lines).toContain("    src/route.ts: boom")
  })
})

describe("reportScanIncidents — the coverage gate", () => {
  it("puts the coverage line first, above the census that explains it", () => {
    const lines = incidentLinesFrom({
      totalFiles: 1200,
      skipped: skippedFiles(1200, "parse-failed", (i) => `src/f${i}.ts`),
      coverageFault: {
        kind: "nothing-parsed",
        totalFiles: 1200,
        dominant: "parse-failed",
        dominantCount: 1200,
      },
    })
    expect(lines[0]).toBe(
      "⚠ 1200 file(s) discovered, 0 parsed — 1200 as parse-failed. The IR is empty and will diff clean against any other empty IR.",
    )
    expect(lines[1]).toContain("1200 file(s) contributed no Symbols")
  })

  it.each([
    [899, 1000, 0.9, "899 of 1000 file(s) parsed (89%), below the minParsedFileRatio floor of 90%"],
    [199, 200, 1, "199 of 200 file(s) parsed (99%), below the minParsedFileRatio floor of 100%"],
    [
      902,
      1000,
      0.904,
      "902 of 1000 file(s) parsed (90%), below the minParsedFileRatio floor of 91%",
    ],
  ])("never prints %i of %i as reaching a floor of %d", (parsedFiles, totalFiles, floor, line) => {
    const lines = incidentLinesFrom({
      totalFiles,
      parsedFiles,
      coverageFault: { kind: "below-floor", parsedFiles, totalFiles, floor },
    })
    expect(lines).toEqual([
      `⚠ ${line}. Raise the coverage, or lower the floor if this is what the workspace looks like now.`,
    ])
  })

  it("labels the line like every other line it owns", () => {
    const lines = incidentLinesFrom(
      { coverageFault: { kind: "nothing-discovered" } },
      'base ref "main"',
    )
    expect(lines[0]).toContain('⚠ base ref "main": No file was discovered')
  })
})

describe("reportScanIncidents — files no Document path can name", () => {
  it("names what has to be renamed, once, however many files sit under it", () => {
    const lines = incidentLinesFrom({
      totalFiles: 3,
      parsedFiles: 3,
      unrepresentableFiles: [
        unspellable("src/v\\1/other.stub", "src/v\\1"),
        unspellable("src/v\\1/util.stub", "src/v\\1"),
        unspellable("odd\\name.stub", "odd\\name.stub"),
      ],
    })
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain("3 file(s) were left out of the IR and out of its counts")
    expect(lines[0]).toContain("under 2 name(s) with no spelling here")
    expect(lines[0]).toContain("write its backslash twice")
    expect(lines[0]).toContain("does not match itself")
    expect(lines.slice(1)).toEqual([
      "    odd\\name.stub",
      "    src/v\\1 — a directory, and the 2 file(s) under it",
    ])
  })

  it("names a top-level name read as a drive under a paragraph of its own, whose ignore advice differs", () => {
    const lines = incidentLinesFrom({
      unrepresentableFiles: [
        driveShaped("d:data/x.ts", "d:data"),
        driveShaped("d:data/y.ts", "d:data"),
        driveShaped("a:notes.ts", "a:notes.ts"),
        unspellable("odd\\name.ts", "odd\\name.ts"),
      ],
    })
    expect(lines).toEqual([
      '⚠ 1 file(s) were left out of the IR and out of its counts, under 1 name(s) with no spelling here: "/" is the only separator a Document path has, so a name holding a backslash cannot be written down at all. Rename each one below. To leave one out with ignore instead, write its backslash twice — a glob pattern spends a single one as an escape, so the name as printed does not match itself.',
      "    odd\\name.ts",
      '⚠ 3 file(s) were left out of the IR and out of its counts, under 2 top-level name(s) a Document path reads as a Windows drive: a path opening with one ASCII letter and ":" names a drive there, and a Document means the same on every platform, so no workspace-relative path can open that way. Rename each one below, or leave it out with ignore, which matches the name as printed.',
      "    a:notes.ts",
      "    d:data — a directory, and the 2 file(s) under it",
    ])
  })

  it("puts them above the census that is recoverable from the IR", () => {
    const lines = incidentLinesFrom({
      totalFiles: 1,
      skipped: [{ path: "src/a.ts", reason: "over-size", detail: "big" }],
      unrepresentableFiles: [unspellable("odd\\name.ts", "odd\\name.ts")],
    })
    const unnameableAt = lines.findIndex((l) => l.includes("out of its counts"))
    expect(unnameableAt).toBeGreaterThanOrEqual(0)
    expect(lines.findIndex((l) => l.includes("contributed no Symbols"))).toBeGreaterThan(
      unnameableAt,
    )
  })

  it("does not cap the list, because nothing else holds a copy of it", () => {
    const lines = incidentLinesFrom({
      unrepresentableFiles: Array.from({ length: 12 }, (_, i) =>
        unspellable(`f${i}\\x.stub`, `f${i}\\x.stub`),
      ),
    })
    expect(lines).toHaveLength(13)
    expect(lines.join("\n")).not.toContain("more")
  })
})

describe("reportScanIncidents — a workspace package no Document path can name", () => {
  const BELOW_A_DRIVE: UnnameableRoot = {
    tool: "pnpm",
    manifestPath: "pnpm-workspace.yaml",
    relativeRoot: "d:data/pkg",
    reason: "drive-shaped-name",
    unnameablePrefix: "d:data",
  }
  const WITH_A_BACKSLASH: UnnameableRoot = {
    tool: "nx",
    manifestPath: "nx.json",
    relativeRoot: "libs/x\\pkg",
    reason: "unspellable-name",
    unnameablePrefix: "libs/x\\pkg",
  }

  it.each<[string, boolean, readonly string[]]>([
    ["beside the packages that were kept", false, []],
    [
      "and that the repository fell back to one component",
      true,
      [
        "⚠ No other workspace package was found, so the whole repository is described as one component.",
      ],
    ],
  ])("names each one and the directory to rename, %s", (_, fellBackToSingleComponent, notice) => {
    const lines = incidentLinesFrom({
      unnameableRoots: [BELOW_A_DRIVE, WITH_A_BACKSLASH],
      fellBackToSingleComponent,
    })
    expect(lines).toEqual([
      '⚠ pnpm package "d:data/pkg" (pnpm-workspace.yaml) is not a component and not on workspace.managers[].roots, and none of its files can be scanned: "d:data" opens with one ASCII letter and ":", which a Document path reads as a Windows drive, so no IR can name it. Rename it.',
      '⚠ nx package "libs/x\\pkg" (nx.json) is not a component and not on workspace.managers[].roots, and none of its files can be scanned: "libs/x\\pkg" holds a backslash, and "/" is the only separator a Document path has, so no IR can name it. Rename it.',
      ...notice,
    ])
  })
})

describe("reportScanIncidents — languages no loaded plugin reads", () => {
  it("gives each Component one line, naming its languages in the order the scan gave them", () => {
    const unread = (component: string | null, language: string, files: number) => ({
      component: component === null ? null : makeComponentId(component),
      language: makeLanguageId(language),
      files,
    })
    const lines = incidentLinesFrom({
      unreadLanguages: [
        unread("ml", "go", 12),
        unread("ml", "py", 10),
        unread("web", "py", 11),
        unread(null, "rs", 13),
      ],
    })

    expect(lines).toEqual([
      `⚠ Component "ml" has files no loaded language plugin reads (12 go, 10 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.`,
      `⚠ Component "web" has files no loaded language plugin reads (11 py): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.`,
      `⚠ The workspace has files in no Component that no loaded language plugin reads (13 rs): none was scanned, and none counts in the IR's stats. Load a plugin for the language, or leave the files out with ignore.`,
    ])
  })
})

describe("reportScanIncidents — LSP enrichment", () => {
  it.each<[string, Partial<LspEnrichmentStats>, string[]]>([
    [
      "reports fallbacks, disabled languages and the request census together",
      {
        filesEnriched: 8,
        filesFellBack: 2,
        languagesDisabled: [makeLanguageId("ts")],
        requestsIssued: 40,
        requestsTimedOut: 3,
        requestsFailed: 1,
      },
      [
        "⚠ LSP enrichment fell back for 2 file(s); some IR field values in those files stay at the untyped tier.",
        "⚠ LSP disabled mid-run for language(s): ts.",
        "⚠ LSP requests: 40 issued · 3 timed out · 1 failed.",
      ],
    ],
    [
      "reports the request census alone when nothing fell back and no language was disabled",
      { requestsFailed: 2 },
      ["⚠ LSP requests: 10 issued · 0 timed out · 2 failed."],
    ],
    [
      "says what the typed tier bought on a run every other counter calls healthy",
      {
        hintsProduced: 0,
        hintsConsumed: 0,
        hintsRejected: {
          ...NO_HINTS_REJECTED,
          unparseableHover: 9,
          ownerClassNotFound: 2,
          memberNotFound: 1,
        },
      },
      ["⚠ LSP receiver hints: 0 produced · 0 resolved a call · 12 rejected."],
    ],
    [
      "reports a healthy typed tier too, as a census rather than an alarm",
      {
        hintsProduced: 30,
        hintsConsumed: 28,
        hintsRejected: { ...NO_HINTS_REJECTED, targetDropped: 2 },
      },
      ["⚠ LSP receiver hints: 30 produced · 28 resolved a call · 2 rejected."],
    ],
    [
      "says no request was made when no language the scan found Symbols in had a server",
      { enabled: false, filesEnriched: 0, requestsIssued: 0 },
      [
        "⚠ LSP enrichment is on, but no language the scan found Symbols in has a server under lsp.servers, so no LSP request was made.",
      ],
    ],
    [
      "stays quiet when the run neither produced nor refused a hint",
      { hintsProduced: 0, hintsConsumed: 0, hintsRejected: NO_HINTS_REJECTED },
      [],
    ],
  ])("%s", (_, stats, expected) => {
    expect(incidentLinesFrom({ lspEnrichment: lsp(stats) })).toEqual(expected)
  })

  it("labels every LSP line, the scan's configuration warnings first", () => {
    const lines = incidentLinesFrom(
      {
        lspWarnings: ["lsp.servers.typescript matches no loaded language plugin"],
        lspEnrichment: lsp({ requestsFailed: 1 }),
      },
      "head",
    )
    expect(lines).toEqual([
      "⚠ head: lsp.servers.typescript matches no loaded language plugin",
      "⚠ head: LSP requests: 10 issued · 0 timed out · 1 failed.",
    ])
  })
})

describe("reportScanIncidents — a package.json value that gave no publicApi entry", () => {
  it.each<[IgnoredPublicApiReason, string, string]>([
    ["package-directory", "./", '"./", the package directory rather than a file'],
    ["directory", "./lib/", '"./lib/", a directory rather than a file'],
    ["absolute-path", "/dist/index.js", '"/dist/index.js", an absolute path'],
    ["parent-segment", "./src/../index.js", '"./src/../index.js", a path with a ".." segment'],
    [
      "drive-shaped-name",
      "C:/dist/index.js",
      '"C:/dist/index.js", a path whose first segment reads as a Windows drive',
    ],
    [
      "unspellable-name",
      "dist\\index.js",
      '"dist\\\\index.js", a path holding a backslash, which no Document path can spell',
    ],
  ])("names the component, the manifest field and the value for %s", (reason, value, said) => {
    const lines = incidentLinesFrom({ ignoredPublicApi: [ignoredMain(value, reason)] }, "base")

    expect(lines).toEqual([
      `⚠ base: Component "demo": pkgs/demo/package.json#main is ${said}, so it gives no publicApi entry.`,
    ])
  })
})

describe("reportScanIncidents — a workspace package manifest it could not read", () => {
  it("names the manifest, why, and what an import of the package now reads as", () => {
    const lines = incidentLinesFrom({
      unreadPackageManifests: [
        { manifestPath: "packages/legacy/package.json", reason: "Unexpected token n" },
      ],
    })

    expect(lines).toEqual([
      "⚠ packages/legacy/package.json could not be read (Unexpected token n), so the package it declares is not known as the workspace's, and an import of its name reads as one from outside the workspace.",
    ])
  })
})

const LEFT_OUT_REMEDY =
  "A declared components list is the whole set: add each package to it, leave its files out with ignore, or remove components to have every package detected."

const leftOut = (count: number) => ({ root: `packages/p${count}`, symbols: count })

describe("reportScanIncidents — a workspace package the declared components leave out", () => {
  it.each<[string, ScanReport["packagesInNoComponent"], string]>([
    ["one Symbol", [{ root: "packages/c", symbols: 1 }], "packages/c (1 Symbol)"],
    [
      "several packages, in the order given",
      [
        { root: "packages/d", symbols: 3 },
        { root: "apps/web", symbols: 2 },
      ],
      "packages/d (3 Symbols), apps/web (2 Symbols)",
    ],
    [
      "more packages than a listing holds",
      Array.from({ length: 12 }, (_, i) => leftOut(i + 1)),
      `${Array.from({ length: 10 }, (_, i) => `packages/p${i + 1} (${i + 1} Symbol${i === 0 ? "" : "s"})`).join(", ")}, and 2 more`,
    ],
  ])("names %s and the ways out", (_, packages, listed) => {
    expect(incidentLinesFrom({ packagesInNoComponent: packages })).toEqual([
      `⚠ ${packages.length} workspace package(s) are in none of the components the config declares, so their Symbols count towards no Component: ${listed}. ${LEFT_OUT_REMEDY}`,
    ])
  })
})

function ignoredMain(
  value: string,
  reason: IgnoredPublicApiReason,
): ScanReport["ignoredPublicApi"][number] {
  return {
    component: makeComponentId("demo"),
    manifestPath: "pkgs/demo/package.json",
    field: "main",
    value,
    reason,
  }
}

describe("reportScanIncidents — the other incidents", () => {
  it("groups unreleased parse trees by plugin, and states what the leak costs", () => {
    const lines = incidentLinesFrom({
      treeReleaseFailures: [
        { plugin: "lang-stub", file: "a.ts", detail: "wasm heap is gone" },
        { plugin: "lang-stub", file: "b.ts", detail: "wasm heap is gone" },
        { plugin: "lang-other", file: "c.rs", detail: "releaseTree is a list, not a function" },
      ],
    })
    expect(lines).toEqual([
      "⚠ 3 parse tree(s) were not released by the plugin that built them. A tree a plugin does not free is not reclaimed by the garbage collector, so a long enough run exhausts the parser's heap.",
      "    lang-stub (2) — a.ts: wasm heap is gone",
      "    lang-other (1) — c.rs: releaseTree is a list, not a function",
    ])
  })

  it("groups an effect plugin's throws by plugin, classify's then dropsCall's, naming each one's first, after the tree leaks", () => {
    const failure = (
      plugin: string,
      method: "classify" | "dropsCall",
      file: string,
      line: number,
      message: string,
    ) => ({
      plugin,
      method,
      file,
      symbolId: `ts:${file}#run`,
      target: "db.query",
      line,
      cause: "threw" as const,
      message,
    })
    const lines = incidentLinesFrom({
      treeReleaseFailures: [{ plugin: "lang-stub", file: "a.ts", detail: "gone" }],
      classifyFailures: [
        failure("effects-logs", "dropsCall", "src/a.ts", 2, "no logger"),
        failure("effects-buggy", "classify", "src/a.ts", 3, "cannot read 'segments'"),
        failure("effects-buggy", "classify", "src/b.ts", 7, "cannot read 'segments'"),
        failure("effects-flaky", "classify", "src/b.ts", 9, "null"),
      ],
    })
    expect(lines.slice(2)).toEqual([
      "⚠ 3 effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked. Each plugin's first is below.",
      "    effects-buggy (2) — src/a.ts:3 db.query: cannot read 'segments'",
      "    effects-flaky (1) — src/b.ts:9 db.query: null",
      "⚠ 1 effect-plugin dropsCall() throw(s) or non-boolean answer(s) were read as false, and the next plugin was asked. Each plugin's first is below.",
      "    effects-logs (1) — src/a.ts:2 db.query: no logger",
    ])
  })

  it("names the framework ids a plugin-named frameworks value stands for, ahead of the tree leaks", () => {
    const lines = incidentLinesFrom(
      {
        treeReleaseFailures: [{ plugin: "lang-stub", file: "a.ts", detail: "gone" }],
        pluginNamedFrameworks: [
          { component: "app", value: "acme-kit", frameworkIds: ["acme-rpc", "acme-web"] },
          { component: "web", value: "lang-typescript", frameworkIds: [] },
        ],
      },
      "head",
    )
    expect(lines.slice(0, 2)).toEqual([
      '⚠ head: Component "app" lists "acme-kit" in frameworks, which names a plugin, not a framework; the IR carries it as written. Write "acme-rpc" or "acme-web".',
      '⚠ head: Component "web" lists "lang-typescript" in frameworks, which names a plugin, not a framework; the IR carries it as written. That plugin provides no framework: remove it, or write the framework id the component is built on.',
    ])
    expect(lines[2]).toContain("parse tree(s) were not released")
  })

  it("says the publicApi values, then a pluginOptions key that names no loaded plugin, unlabelled, between the frameworks line and the unrepresentable files", () => {
    const lines = incidentLinesFrom(
      {
        unrepresentableFiles: [unspellable("odd\\name.ts", "odd\\name.ts")],
        pluginNamedFrameworks: [{ component: "web", value: "lang-typescript", frameworkIds: [] }],
        ignoredPublicApi: [ignoredMain("./lib/", "directory"), ignoredMain("/", "absolute-path")],
        loadedPlugins: ["lang-typescript", "effects-prisma"],
        strayPluginOptions: [{ key: "effects-prsima", hintEntry: null }],
      },
      "head",
    )
    expect(lines[0]).toContain('⚠ head: Component "web" lists "lang-typescript"')
    expect(lines.slice(1, 3)).toEqual([
      '⚠ head: Component "demo": pkgs/demo/package.json#main is "./lib/", a directory rather than a file, so it gives no publicApi entry.',
      '⚠ head: Component "demo": pkgs/demo/package.json#main is "/", an absolute path, so it gives no publicApi entry.',
    ])
    expect(lines[3]).toBe(
      '⚠ pluginOptions["effects-prsima"] names no loaded plugin (loaded: lang-typescript, effects-prisma).',
    )
    expect(lines[4]).toContain("⚠ head: 1 file(s) were left out of the IR and out of its counts")
  })

  it("names every file behind the recoverable-error count, uncapped and unlabelled", () => {
    const parseErrorFiles = Array.from({ length: 12 }, (_, i) => ({
      path: `src/c${i}.tsx`,
      detail: "3:5 — syntax error",
    }))
    const lines = incidentLinesFrom({ parseErrorFiles, parseErrorCount: 12 }, 'base ref "main"')
    expect(lines).toEqual([
      '⚠ base ref "main": 12 file(s) had recoverable parse errors.',
      ...parseErrorFiles.map((file) => `    ${file.path}: 3:5 — syntax error`),
    ])
  })

  it("names the effect-classify timeout budget", () => {
    expect(incidentLinesFrom({ timeoutCount: 4 })).toEqual([
      "⚠ 4 effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.",
    ])
  })

  function configLinesAt(configSource: string): string[] {
    return incidentLinesFrom({ configSource, workspaceRoot: resolve("/repo") }, 'base ref "main"')
  }

  function configLine(where: string, configSource: string): string {
    return `⚠ base ref "main": Config ${configSource} ${where} the workspace root ${resolve("/repo")}. Paths inside it (ignore, components[].roots, relative plugin refs) resolve against the root, not against the config's own directory, and the scan covers the whole workspace.`
  }

  it.each([
    ["sits below", "/repo/apps/web/aburi.json"],
    ["sits below", "/repo/..cache/aburi.json"],
    ["is outside", "/shared/aburi.json"],
    ["is outside", "/repo-tools/aburi.json"],
    ["is outside", "/aburi.json"],
  ])(
    "says a config %s the workspace root when it is at %s, labelled like the rest",
    (where, at) => {
      const configSource = resolve(at)
      expect(configLinesAt(configSource)).toEqual([configLine(where, configSource)])
    },
  )

  it.runIf(process.platform === "win32")(
    "says a config on a share, which no path from the root reaches, is outside the root",
    () => {
      const configSource = "\\\\host\\share\\aburi.json"
      expect(configLinesAt(configSource)).toEqual([configLine("is outside", configSource)])
    },
  )

  it("stays quiet about a config the caller pinned, however far from the root it is", () => {
    const lines = incidentLinesFrom({
      configSource: "/repo/aburi.json",
      workspaceRoot: "/tmp/aburi-worktree-x/base",
      configPinnedByCaller: true,
    })
    expect(lines).toEqual([])
  })
})
