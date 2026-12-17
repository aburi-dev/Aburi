import { detectComponents } from "@aburi/core"
import { nestjsFrameworkPlugin } from "@aburi/framework-nestjs"
import { reactFrameworkPlugin } from "@aburi/framework-react"
import { langTypescriptPlugin, parseTypescriptFile } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { CORE_FRAMEWORK_DETECTION } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { componentSizes, DEFAULT_FILES, generateCorpus, writeCorpus } from "../corpus.mjs"
import { measurementFaults, readOutcome } from "../report.mjs"

const corpus = generateCorpus()
const sources = corpus.files.filter((file) => /\.tsx?$/.test(file.path))

function roleOf(path) {
  if (path.endsWith(".controller.ts")) return "controller"
  if (path.endsWith(".tsx")) return "react"
  return "plain"
}

// A cursor visits each node without allocating one for it, as `children` does.
function leaves(tree) {
  const cursor = tree.walk()
  let count = 0
  try {
    for (;;) {
      if (cursor.gotoFirstChild()) continue
      count++
      while (!cursor.gotoNextSibling()) if (!cursor.gotoParent()) return count
    }
  } finally {
    cursor.delete()
  }
}

describe("the reference corpus", () => {
  it("is the same bytes for the same seed, and other bytes for another", () => {
    expect(generateCorpus()).toEqual(corpus)
    expect(generateCorpus({ seed: 2 }).files).not.toEqual(corpus.files)
  })

  it("holds 1,200 TypeScript sources in Components of 400, 190, 150, 140, 120, 90, 60 and 50", () => {
    expect(sources).toHaveLength(DEFAULT_FILES)
    expect(componentSizes(DEFAULT_FILES)).toEqual([400, 190, 150, 140, 120, 90, 60, 50])
    expect(corpus.components.map((component) => component.files)).toEqual(
      componentSizes(DEFAULT_FILES),
    )
    for (const { root, files } of corpus.components) {
      expect(sources.filter((file) => file.path.startsWith(`${root}/`))).toHaveLength(files)
    }
  })

  it("splits each Component into controllers, React components and plain modules, 3:3:4", () => {
    for (const { root, files, features } of corpus.components) {
      const roles = { controller: 0, react: 0, plain: 0 }
      for (const file of sources) if (file.path.startsWith(`${root}/`)) roles[roleOf(file.path)]++
      expect(roles).toEqual({ controller: files * 0.3, react: files * 0.3, plain: files * 0.4 })
      expect(features).toBe(roles.controller)
    }
  })

  it.each([80, 85, 1205])(
    "sizes %i files in whole tens a Component, the rest in the largest",
    (total) => {
      const sizes = componentSizes(total)
      expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(total)
      expect(sizes.slice(1).every((size) => size >= 10 && size % 10 === 0)).toBe(true)
      expect(sizes[0]).toBe(Math.max(...sizes))
    },
  )

  it("refuses fewer files than eight Components of ten", () => {
    expect(() => generateCorpus({ files: 79 })).toThrow(/at least 80/)
  })

  // Parsing all 1,200 files takes a few seconds alone, and several times the default budget on a
  // CI runner that runs every package's suite at once.
  it("parses clean, at 815 tokens a file", { timeout: 180_000 }, async () => {
    let tokens = 0
    for (const file of sources) {
      const { tree, errors } = await parseTypescriptFile(file)
      expect(errors, file.path).toEqual([])
      tokens += leaves(tree)
      tree.delete()
    }
    expect(Math.round(tokens / sources.length)).toBe(815)
  })
})

describe("a scan of a smaller corpus of the same shape", () => {
  const workspace = useScratchWorkspace("perf-1k")

  it("finds every Component, with NestJS and React in each, and classifies both", async () => {
    const small = generateCorpus({ files: 80 })
    await writeCorpus(workspace.root, small.files, small.config)
    const { components } = await detectComponents({
      workspaceRoot: workspace.root,
      frameworkDetection: CORE_FRAMEWORK_DETECTION,
    })
    const { ir } = await scanWith(
      workspace.root,
      {
        languages: [langTypescriptPlugin],
        frameworks: [nestjsFrameworkPlugin, reactFrameworkPlugin],
      },
      {},
      { components },
    )

    expect(ir.stats.parsedFiles).toBe(80)
    expect(ir.components.map(({ id, frameworks }) => ({ id, frameworks }))).toEqual(
      small.components
        .map(({ id }) => ({ id, frameworks: ["nestjs", "react"] }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    )
    const classified = (extKind) =>
      ir.symbols.filter((symbol) => symbol.extKind === extKind).map((symbol) => symbol.component)
    for (const { id } of small.components) {
      expect(classified("framework:nestjs:controller")).toContain(id)
      expect(classified("framework:react:component")).toContain(id)
    }
    const clean = { runs: 1, exitCodes: [0], deterministic: null, recoverableParseErrors: 0 }
    const shape = { files: 80, components: small.components, declarations: small.declarations }
    expect(measurementFaults(clean, readOutcome(ir), shape)).toEqual([])
  })
})
