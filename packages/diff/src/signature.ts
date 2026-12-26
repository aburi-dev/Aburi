import { type Signature, typeByPosition } from "@aburi/types"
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
  const same = (a: string, b: string) => sameType(baseSig, a, headSig, b)
  const inputsScore = compareInOrder(inputTypesOf(baseSig), inputTypesOf(headSig), same)
  const outputsScore = compareInOrder(baseSig.outputs, headSig.outputs, same)
  const throwsScore = jaccardRatio(baseSig.throws, headSig.throws)
  return mean([inputsScore, outputsScore, throwsScore])
}

/**
 * Whether two types are one but for the parameter names in them. Equal texts are too, since a
 * Document written before a signature told those names apart says nothing of them.
 */
export function sameType(
  base: Signature,
  baseType: string,
  head: Signature,
  headType: string,
): boolean {
  return baseType === headType || typeByPosition(base, baseType) === typeByPosition(head, headType)
}

function inputTypesOf(signature: Signature): string[] {
  return signature.inputs.map((input) => input.type)
}

// Positions are read over the longer list, so a parameter added after existing ones costs one
// position rather than the whole axis; the first one added to an empty list still costs it all.
function compareInOrder(
  a: readonly string[],
  b: readonly string[],
  same: (a: string, b: string) => boolean,
): Ratio {
  const longer = Math.max(a.length, b.length)
  if (longer === 0) return WHOLE
  const matches = a.filter((type, index) => {
    const other = b[index]
    return other !== undefined && same(type, other)
  }).length
  return { numerator: matches, denominator: longer }
}
