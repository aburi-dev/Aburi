import { posix } from "node:path"
import { toNfc } from "../codepoints"

/** The walk skips a `!` entry of `ignore`; an extglob's `!(` is a pattern like any other. */
export function isNegated(pattern: string): boolean {
  return pattern.startsWith("!") && !pattern.startsWith("!(")
}

/** The walk reads an `ignore` entry that does not end in `*` as a directory too; the IR spells every path in NFC. */
export function asTheWalkReads(pattern: string): string {
  return posix.normalize(toNfc(pattern.endsWith("*") ? pattern : `${pattern}/**`))
}
