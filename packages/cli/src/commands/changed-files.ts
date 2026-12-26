import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { stripUtf8Bom } from "@aburi/core"
import { changedSourceReader } from "@aburi/diff"
import type { ChangedSourceOf, IR, SymbolChange } from "@aburi/types"
import { spelledOnDisk } from "../disk-spelling"
import type { GitRunner } from "../git/runner"
import type { DiffSide } from "./diff-revisions"

/** The text of files of each side, by the path the side's IR holds. */
export type SideTexts = Readonly<Record<DiffSide, ReadonlyMap<string, string>>>

/** Reads a file of one revision by its IR path; null where it cannot. */
export type FileReader = (file: string) => Promise<string | null>

/**
 * The files a Symbol whose code differs between the two sides can be in, read from the revisions
 * the scans read. Which Symbols the diff pairs is not known yet, so a Symbol the other side holds
 * alike is all that leaves its file out.
 */
export async function readChangedFiles(
  irs: Readonly<Record<DiffSide, IR>>,
  readers: Readonly<Record<DiffSide, FileReader>>,
): Promise<SideTexts> {
  const [base, head] = await Promise.all([
    readTexts(changedFiles(irs.base, irs.head), readers.base),
    readTexts(changedFiles(irs.head, irs.base), readers.head),
  ])
  return { base, head }
}

/** What the texts say changed inside a pair of `changes`. */
export function changedSourceIn(
  changes: readonly SymbolChange[],
  texts: SideTexts,
): ChangedSourceOf {
  return changedSourceReader(changes, (revision, file) => texts[revision].get(file) ?? null)
}

/** An `ls-tree` entry of a file that is no link, whose text is that of its target. */
const REGULAR_FILE = /^100\d{3} blob [0-9a-f]+\t(.+)$/s

/** Reads the files of a tree on disk. */
export function treeReader(root: string): FileReader {
  // A file gone since the scan leaves the report without its lines, not the run without a report.
  return (file) => readFile(resolve(root, spelledOnDisk(root, file)), "utf8").catch(() => null)
}

/** Reads the files of a commit no tree on disk holds, as a checkout of it would write them. */
export function commitReader(git: GitRunner, cwd: string, commit: string): FileReader {
  let committed: Promise<ReadonlyMap<string, string>> | null = null
  return async (file) => {
    try {
      committed ??= filesOfCommit(git, cwd, commit)
      const path = (await committed).get(file)
      if (path === undefined) return null
      return (await git.run(["cat-file", "--filters", `${commit}:${path}`], { cwd })).stdout
    } catch {
      return null
    }
  }
}

/** The files `commit` holds, as it spells them, by the path an IR of it holds. */
async function filesOfCommit(
  git: GitRunner,
  cwd: string,
  commit: string,
): Promise<ReadonlyMap<string, string>> {
  const { stdout } = await git.run(["ls-tree", "-r", "-z", "--full-tree", commit], { cwd })
  const paths = stdout.split("\0").flatMap((entry) => REGULAR_FILE.exec(entry)?.[1] ?? [])
  return new Map(paths.map((path) => [path.normalize("NFC"), path]))
}

function changedFiles(side: IR, other: IR): string[] {
  const syntaxOf = new Map(other.symbols.map(({ id, fingerprint }) => [id, fingerprint.syntax]))
  const files = side.symbols
    .filter(({ id, fingerprint }) => syntaxOf.get(id) !== fingerprint.syntax)
    .map(({ source }) => source.file)
  return [...new Set(files)]
}

async function readTexts(files: readonly string[], read: FileReader): Promise<Map<string, string>> {
  const texts = new Map<string, string>()
  for (const file of files) {
    const text = await read(file)
    if (text !== null) texts.set(file, stripUtf8Bom(text))
  }
  return texts
}
