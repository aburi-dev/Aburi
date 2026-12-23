import type { Signature } from "@aburi/types"
import { mean, NONE, quotient, type Ratio, WHOLE } from "./ratio"
import { jaccardRatio } from "./similarity"

export function signatureSimilarity(
  base: Signature | null | undefined,
  head: Signature | null | undefined,
): number {
  return quotient(signatureSimilarityRatio(base, head))
}

export function signatureSimilarityRatio(
  base: Signature | null | undefined,
  head: Signature | null | undefined,
): Ratio {
  const baseSig = base ?? null
  const headSig = head ?? null
  if (baseSig === null && headSig === null) return WHOLE
  if (baseSig === null || headSig === null) return NONE
  const inputsScore = compareOrderedTypes(
    baseSig.inputs.map((input) => input.type),
    headSig.inputs.map((input) => input.type),
  )
  const outputsScore = compareOrderedTypes(baseSig.outputs, headSig.outputs)
  const throwsScore = jaccardRatio(baseSig.throws, headSig.throws)
  return mean([inputsScore, outputsScore, throwsScore])
}

// Positions are read over the longer list, so a parameter added after existing ones costs one
// position rather than the whole axis; the first one added to an empty list still costs it all.
function compareOrderedTypes(a: readonly string[], b: readonly string[]): Ratio {
  const longer = Math.max(a.length, b.length)
  if (longer === 0) return WHOLE
  let matches = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) matches++
  }
  return { numerator: matches, denominator: longer }
}
