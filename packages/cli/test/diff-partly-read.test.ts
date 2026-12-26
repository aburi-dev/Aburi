import { useScratchWorkspace } from "@aburi/test-support"
import type { IR, PartlyReadFile } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffDocuments, documentWith, symbolFor } from "./ir-documents"

const workspace = useScratchWorkspace("diff-partly-read")

const symbols = [symbolFor("ts:src/kept.ts#kept")]

function broken(path: string): PartlyReadFile {
  return { path, errorCount: 1, firstErrorLine: 3, contentHash: "aaaaaaaaaaaa" }
}

const PREDATES = documentWith({ symbols })

async function saidOf(base: IR, head: IR): Promise<string> {
  return (await diffDocuments(workspace.root, base, head)).said
}

describe("aburi diff of two documents — the files read in part", () => {
  it("names those that are not known to be the same", async () => {
    const said = await saidOf(
      documentWith({ symbols, partlyRead: [] }),
      documentWith({ symbols, partlyRead: [broken("src/a.ts")] }),
    )

    expect(said).toContain("1 file(s) hold parse errors")
    expect(said).toContain("see partlyRead[] in diff.json: src/a.ts.")
  })

  it("says nothing of one that moved without an edit", async () => {
    const said = await saidOf(
      documentWith({ symbols, partlyRead: [broken("src/old.ts")] }),
      documentWith({ symbols, partlyRead: [broken("src/new.ts")] }),
    )

    expect(said).not.toContain("parse errors")
  })

  it.each([
    ["base", "head"],
    ["head", "base"],
  ])(
    "says which it cannot compare when the %s document predates the list",
    async (older, newer) => {
      const listed = documentWith({ symbols, partlyRead: [broken("src/a.ts"), broken("src/b.ts")] })
      const said = await (older === "base" ? saidOf(PREDATES, listed) : saidOf(listed, PREDATES))

      expect(said).toContain(
        `${older} IR has no stats.partlyReadFiles, so this diff cannot tell which of the 2 file(s) the ${newer} IR read with parse errors have changed, and partlyRead[] names none: src/a.ts, src/b.ts.`,
      )
    },
  )

  it.each([
    ["neither document has the list", PREDATES],
    ["the document that has it names no file", documentWith({ symbols, partlyRead: [] })],
  ])("says nothing when %s", async (_, head) => {
    expect(await saidOf(PREDATES, head)).not.toContain("partlyRead")
  })
})
