import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { stripUtf8Bom } from "@aburi/core"
import type { IR } from "@aburi/types"
import type { DiffSide } from "./diff-revisions"

/** The text of files of each side, by the path the side's IR holds. */
export type SideTexts = Readonly<Record<DiffSide, ReadonlyMap<string, string>>>

/**
 * The files a Symbol whose code differs between the two sides can be in, read from the trees the
 * scans read while those are still there. Which Symbols the diff pairs is not known yet, so a
 * Symbol the other side holds alike is all that leaves its file out.
 */
export async function readChangedFiles(
  irs: Readonly<Record<DiffSide, IR>>,
  roots: Readonly<Record<DiffSide, string>>,
): Promise<SideTexts> {
  const [base, head] = await Promise.all([
    readTexts(roots.base, changedFiles(irs.base, irs.head)),
    readTexts(roots.head, changedFiles(irs.head, irs.base)),
  ])
  return { base, head }
}

function changedFiles(side: IR, other: IR): string[] {
  const syntaxOf = new Map(other.symbols.map(({ id, fingerprint }) => [id, fingerprint.syntax]))
  const files = side.symbols
    .filter(({ id, fingerprint }) => syntaxOf.get(id) !== fingerprint.syntax)
    .map(({ source }) => source.file)
  return [...new Set(files)]
}

async function readTexts(root: string, files: readonly string[]): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (const file of files) {
    // A file gone since the scan leaves the report without its lines, not the run without a report.
    const text = await readFile(resolve(root, file), "utf8").catch(() => null)
    if (text !== null) texts.set(file, stripUtf8Bom(text))
  }
  return texts
}
