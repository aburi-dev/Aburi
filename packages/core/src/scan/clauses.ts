import { toNfc } from "../codepoints"
import type { RefusedDeclaration } from "../endpoints/declarations"
import { compareCodeUnit } from "../order"

/**
 * The clauses an effect plugin reads off a call, as the Document lists them: in NFC and ascending;
 * null where it names none, and refused, with the reason, where they are no list of names.
 */
export function writtenClauses(declared: unknown): string[] | RefusedDeclaration | null {
  if (declared === undefined) return null
  if (!Array.isArray(declared)) return { refused: "they are not a list" }
  const names: unknown[] = declared
  if (!names.every((name): name is string => typeof name === "string" && name.length > 0)) {
    return { refused: "one of them is not a non-empty string" }
  }
  return names.length === 0 ? null : names.map(toNfc).sort(compareCodeUnit)
}
