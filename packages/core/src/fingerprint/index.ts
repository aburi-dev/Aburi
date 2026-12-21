import type { Fingerprint, Symbol as IRSymbol } from "@aburi/types"
import { CoreError } from "../errors"
import { apiFingerprint } from "./api"
import { ZERO_FINGERPRINT } from "./hash"
import { logicFingerprint } from "./logic"
import { shapeFingerprint } from "./shape"
import { syntaxFingerprint } from "./syntax"

export { apiFingerprint } from "./api"
export { FP_HEX_LENGTH, hashCanonicalObject, hashRawString, ZERO_FINGERPRINT } from "./hash"
export {
  canonicalLocalEffect,
  canonicalLogicRule,
  type LogicEffect,
  type LogicRequest,
  type LogicRule,
  logicFingerprint,
  logicNamesNothing,
  logicShapeFingerprint,
} from "./logic"
export { normalizeShape, shapeFingerprint } from "./shape"
export { lastQnameSegment } from "./short-name"
export { normalizeFingerprintString } from "./string"
export { syntaxFingerprint } from "./syntax"

export interface ComputeFingerprintInput {
  symbol: IRSymbol
  normalizedAstString?: string
}

export function computeSymbolFingerprint(input: ComputeFingerprintInput): Fingerprint {
  const { symbol } = input
  const shape = symbol.shape === undefined ? {} : { shape: shapeFingerprint(symbol.shape) }
  if (symbol.dropped) {
    return { api: ZERO_FINGERPRINT, logic: ZERO_FINGERPRINT, syntax: ZERO_FINGERPRINT, ...shape }
  }
  if (input.normalizedAstString === undefined) {
    throw new CoreError(
      `computeSymbolFingerprint requires normalizedAstString for the non-dropped Symbol "${symbol.id}"; a missing string would collapse the syntax axis to a shared hash across every AST-less Symbol`,
      { code: "non-plain-json", value: symbol.id },
    )
  }
  return {
    api: apiFingerprint(symbol),
    logic: logicFingerprint(symbol),
    syntax: syntaxFingerprint(input.normalizedAstString),
    ...shape,
  }
}
