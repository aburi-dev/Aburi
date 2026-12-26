import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import type { SkippedFile } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { EXIT } from "../src"
import { type DocumentShape, symbolFor, writeScannedWorkspace } from "./ir-documents"
import { runCliIn } from "./run-cli"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("explain-cli")

const KEPT = symbolFor("ts:src/kept.ts#kept")
const TWICE = symbolFor("ts:src/kept2.ts#keptTwice")
const SYMBOL_BREAK = "\n---\n\n"
const ROUTE_LOST: SkippedFile = { path: "src/route.ts", reason: "parse-failed" }

async function explain(document: DocumentShape, ...argv: string[]) {
  await writeScannedWorkspace(workspace.root, document)
  return runCliIn(workspace.root, ["explain", ...argv, "--no-rescan"])
}

describe("aburi explain — what the user reads", () => {
  it("prints the answer on stdout", async () => {
    const { code, stdout, stderr } = await explain({ symbols: [KEPT] }, "kept")
    expect(code).toBe(EXIT.SUCCESS)
    expect(stdout).toContain("kept")
    expect(stdout.endsWith("\n")).toBe(true)
    expect(stderr).toBe("")
  })

  it.each([
    ["a Symbol", KEPT.id, 1],
    ["a glob's Symbols", "kept*", 2],
  ])(
    "writes %s to --output as it would print them, saying where instead",
    async (_, argument, pages) => {
      const document = { symbols: [KEPT, TWICE] }
      const printed = await explain(document, argument)

      const { code, stdout } = await explain(document, argument, "--output", "answer.md")

      const written = resolve(workspace.root, "answer.md")
      expect(code).toBe(EXIT.SUCCESS)
      expect(stdout).toBe(`→ ${written}\n`)
      const markdown = await readFile(written, "utf8")
      expect(markdown).toBe(printed.stdout)
      expect(markdown.split(SYMBOL_BREAK)).toHaveLength(pages)
    },
  )

  it("lists the candidates of an ambiguous pattern and asks for the full id", async () => {
    const { code, stdout } = await explain({ symbols: [KEPT, TWICE] }, "kep")
    expect(code).toBe(EXIT.INPUT_ERROR)
    expect(stdout).toBe(
      `Multiple matches for "kep":\n  ${KEPT.id}\n  ${TWICE.id}\n\nSpecify the full id to disambiguate.\n`,
    )
  })

  it("lists the first 50 candidates in the document's order, counting the rest", async () => {
    const symbols = Array.from({ length: 53 }, (_, i) => symbolFor(`ts:src/kept.ts#kept${i + 10}`))
    const { code, stdout } = await explain({ symbols }, "kept")
    const [heading, ...lines] = stdout.split("\n")
    expect(code).toBe(EXIT.INPUT_ERROR)
    expect(heading).toBe('Multiple matches for "kept":')
    expect(lines.slice(0, 50)).toEqual(symbols.slice(0, 50).map(({ id }) => `  ${id}`))
    expect(lines.slice(50)).toEqual([
      "  …and 3 more",
      "",
      "Specify the full id to disambiguate, or a longer part of the name to shorten the list.",
      "",
    ])
  })

  it("prints every Symbol a glob spells, one after another, where a substring would be ambiguous", async () => {
    const { code, stdout } = await explain({ symbols: [KEPT, TWICE] }, "kept*")
    const sections = stdout.split(SYMBOL_BREAK)
    expect(code).toBe(EXIT.SUCCESS)
    expect(sections).toHaveLength(2)
    expect(sections[0]).toContain("`kept`")
    expect(sections[1]).toContain("`keptTwice`")
  })

  it("names the file a path asked about and why it was never analysed, with stdout empty", async () => {
    const { code, stdout, stderr } = await explain(
      { symbols: [KEPT], skipped: [ROUTE_LOST] },
      "src/route.ts",
    )
    expect(code).toBe(EXIT.GATE)
    expect(stdout).toBe("")
    expect(stderr).toBe(
      'Cannot answer "src/route.ts": this IR never analysed src/route.ts (parse-failed), so it cannot say what that file declares.\n',
    )
  })

  it("says it was the id that named the file, not the question", async () => {
    const { code, stderr } = await explain(
      { symbols: [KEPT], skipped: [ROUTE_LOST] },
      "ts:src/route.ts#handleRequest",
    )
    expect(code).toBe(EXIT.GATE)
    expect(stderr).toContain("the file that id names")
  })

  it.skipIf(process.platform === "win32").each([
    [
      "src/weird\\name.ts",
      '"src/weird\\name.ts" holds a backslash, and "/" is the only separator a Document path has',
    ],
    [
      "d:data/x.ts",
      '"d:data" opens with one ASCII letter and ":", which a Document path reads as a Windows drive',
    ],
  ])("says why no IR can name %s, with stdout empty", async (argument, why) => {
    const { code, stdout, stderr } = await explain({ symbols: [KEPT] }, argument)
    expect(code).toBe(EXIT.GATE)
    expect(stdout).toBe("")
    expect(stderr).toBe(
      `Cannot answer "${argument}": no IR can name this file. ${why}, so nothing Aburi writes can refer to it. Rename it.\n`,
    )
  })

  it("says exactly No matches when the document covered everything", async () => {
    const { code, stderr } = await explain({ symbols: [KEPT] }, "handleRequest")
    expect(code).toBe(EXIT.RUNTIME)
    expect(stderr).toBe('No matches for "handleRequest".\n')
  })

  it.each<[string, DocumentShape, string, string]>([
    [
      "names the losses in stats.skippedFiles",
      { symbols: [KEPT], skipped: [ROUTE_LOST] },
      "stats.skippedFiles",
      "predates",
    ],
    [
      "says it cannot name them when the document predates the list",
      { symbols: [KEPT], unnamedLosses: 1 },
      "predates",
      "names 1",
    ],
  ])(
    "keeps No matches and counts the doubt under it when it %s",
    async (_, document, says, doesNotSay) => {
      const { code, stderr } = await explain(document, "handleRequest")
      expect(code).toBe(EXIT.RUNTIME)
      expect(stderr).toContain('No matches for "handleRequest".')
      expect(stderr).toContain("1 file(s)")
      expect(stderr).toContain(says)
      expect(stderr).not.toContain(doesNotSay)
    },
  )
})

describe("aburi explain --max-bytes", () => {
  const THRICE = symbolFor("ts:src/kept3.ts#keptThrice")
  const GLOBBED = { symbols: [KEPT, TWICE, THRICE] }
  const bytes = (text: string) => Buffer.byteLength(text, "utf8")

  /** The pages `aburi explain <argument>` prints uncapped, one per Symbol. */
  async function pagesOf(document: DocumentShape, argument: string): Promise<string[]> {
    return (await explain(document, argument)).stdout.split(SYMBOL_BREAK)
  }

  /** The cap at which `body` under the note `noteAt(cap)` takes exactly `cap` bytes. */
  function capFitting(body: string, noteAt: (cap: number) => string): number {
    let cap = bytes(body) + bytes(noteAt(0))
    while (bytes(body) + bytes(noteAt(cap)) !== cap) cap = bytes(body) + bytes(noteAt(cap))
    return cap
  }

  it("keeps a glob's Symbols in order while they fit, under a note saying how many are shown", async () => {
    const [first = "", second = ""] = await pagesOf(GLOBBED, "kept*")
    const twoOf = (cap: number) =>
      `> ⚠ **The first 2 of 3 Symbols that match "kept*" are shown**, to keep this answer within ${cap} bytes: narrow the pattern, or raise --max-bytes.\n\n`
    const body = first + SYMBOL_BREAK + second
    const cap = capFitting(body, twoOf)

    const fitting = await explain(GLOBBED, "kept*", "--max-bytes", String(cap))
    const short = await explain(GLOBBED, "kept*", "--max-bytes", String(cap - 1))

    expect(fitting.code).toBe(EXIT.SUCCESS)
    expect(fitting.stdout).toBe(twoOf(cap) + body)
    expect(short.stdout).toBe(
      `> ⚠ **The first of 3 Symbols that match "kept*" is shown**, to keep this answer within ${cap - 1} bytes: narrow the pattern, or raise --max-bytes.\n\n${first}`,
    )
  })

  it("keeps the first of a file's Symbols whatever the cap, saying whether it alone is over it", async () => {
    const many = {
      symbols: [
        symbolFor("ts:src/many.ts#alpha", "src/many.ts"),
        symbolFor("ts:src/many.ts#beta", "src/many.ts"),
      ],
    }
    await writeFileAt(workspace.root, "src/many.ts", "export const x = 1\n")
    const [first = ""] = await pagesOf(many, "src/many.ts")
    const firstOf = (budget: string) =>
      `> ⚠ **The first of 2 Symbols in "src/many.ts" is shown**, ${budget} bytes: explain the others by id, or raise --max-bytes.\n\n`
    const withNote = capFitting(first, (cap) => firstOf(`to keep this answer within ${cap}`))

    for (const [cap, budget] of [
      [bytes(first) - 1, "and it alone is over"],
      [bytes(first), "and with this note it is over"],
      [withNote - 1, "and with this note it is over"],
      [withNote, "to keep this answer within"],
    ] as const) {
      const { code, stdout } = await explain(many, "src/many.ts", "--max-bytes", String(cap))
      expect(code).toBe(EXIT.SUCCESS)
      expect(stdout).toBe(firstOf(`${budget} ${cap}`) + first)
    }
  })

  it.each([
    ["a single Symbol, however large", [KEPT], KEPT.id, "10"],
    ["a glob's Symbols within the cap", [KEPT, TWICE, THRICE], "kept*", "1000000"],
  ])("leaves %s as it is", async (_, symbols, argument, cap) => {
    const uncapped = await explain({ symbols }, argument)

    const capped = await explain({ symbols }, argument, "--max-bytes", cap)

    expect(capped).toEqual(uncapped)
  })

  it.each(["0", "64kb"])(
    "refuses %j, which is not a plain byte count, at exit 2",
    async (value) => {
      const { code, stdout, stderr } = await explain(GLOBBED, "kept*", "--max-bytes", value)

      expect(code).toBe(EXIT.INPUT_ERROR)
      expect(stdout).toBe("")
      expect(stderr).toContain(`--max-bytes must be a positive integer (got "${value}")`)
    },
  )
})
