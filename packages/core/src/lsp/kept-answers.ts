import type { LspServerConfig } from "@aburi/types"
import { sha256Hex } from "../fingerprint/hash"
import type { SourceColumns } from "./document-symbols"
import type { LanguageFile } from "./file-pass"
import type { HoverReading } from "./hover-jobs"

/** What a language server answered about one file, as the pass reads it. Plain data. */
export interface FileAnswers {
  /** Names all the answers rest on, so they are the server's still while it reads the same. */
  readonly key: string
  /** By Symbol of the file, in id order. */
  readonly columns: readonly (SourceColumns | null)[]
  /** By call asked about, in the order asked. */
  readonly hovers: readonly (HoverReading | null)[]
}

/** By file path. */
export type LspAnswers = ReadonlyMap<string, FileAnswers>

/** Has the pass read what an earlier scan was answered in place of asking again. */
export interface AnswerKeeping {
  readonly answers: LspAnswers
  /**
   * Names what a type `file` writes can rest on, `file` and what it imports included; null where
   * that is not known, and the server is asked about the file's calls each time.
   */
  readonly typesOf: (file: string) => string | null
}

/** A file with no call to ask about is asked only where its declarations are, which its own text says. */
export function answersKey(
  { read, symbols, jobs, path }: LanguageFile,
  server: LspServerConfig,
  { typesOf }: AnswerKeeping,
): string | null {
  const types = jobs.length === 0 ? "" : typesOf(path)
  if (types === null) return null
  return sha256Hex(
    JSON.stringify([
      server,
      read.fsPath,
      sha256Hex(read.content),
      symbols.map(({ id, name, source }) => [id, name, source.startLine]),
      jobs.map(({ callLine, column }) => [callLine, column]),
      types,
    ]),
  )
}
