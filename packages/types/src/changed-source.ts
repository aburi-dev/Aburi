import type { SymbolChanged, SymbolMovedChanged } from "./generated/diff"

/** A line of a changed Symbol's source that one revision holds and the other does not. */
export interface ChangedLine {
  readonly revision: "base" | "head"
  /** 1-based, in that revision's file. */
  readonly line: number
  readonly text: string
}

/** What the source says changed inside a Symbol the two revisions both hold. */
export interface ChangedSource {
  /** Top to bottom, the base's lines of each place before the head's. */
  readonly lines: readonly ChangedLine[]
  /** Lines did change, and every one is a line of a Symbol inside this one that the diff lists too. */
  readonly membersOnly: boolean
}

/** What the two texts of a pair say, or null where either cannot be read. */
export type ChangedSourceOf = (change: SymbolChanged | SymbolMovedChanged) => ChangedSource | null
