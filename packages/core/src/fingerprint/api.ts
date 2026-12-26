import {
  type Decorator,
  type Symbol as IRSymbol,
  type Signature,
  typeByPosition,
} from "@aburi/types"
import { exportNames } from "../export-names"
import { DEFAULT_EXPORT_QNAME } from "../id"
import { DEFAULT_EXPORT_NAME } from "../import-edge"
import { compareCodeUnit } from "../order"
import { hashCanonicalObject } from "./hash"
import { lastQnameSegment } from "./short-name"
import { normalizeFingerprintString } from "./string"

interface ApiInput {
  decorators: Array<{ name: string; raw: string; boundary: boolean }>
  exportedAs?: string[]
  extKind: string | null
  kind: string
  shortName: string
  signature: ApiSignature | null
  visibility: string
}

interface ApiSignature extends ApiCall {
  overloads?: ApiCall[]
}

interface ApiCall {
  async: boolean
  generator: boolean
  inputs: ApiParameter[]
  outputs: string[]
  receiver?: string
  throws: string[]
  typeParameters: string[]
}

/** One parameter as the api axis sees it: everything about it a caller writes against. */
interface ApiParameter {
  type: string
  optional?: true
  rest?: true
  modifiers?: string[]
  decorators?: string[]
}

export function apiFingerprint(symbol: IRSymbol): string {
  return hashCanonicalObject(buildApiInput(symbol))
}

function buildApiInput(symbol: IRSymbol): ApiInput {
  const exportedAs = canonicalizeExportNames(symbol)
  return {
    decorators: canonicalizeDecorators(symbol.decorators),
    ...(exportedAs === null ? {} : { exportedAs }),
    extKind: symbol.extKind ?? null,
    kind: symbol.kind,
    shortName: lastQnameSegment(symbol.name),
    signature: symbol.signature ? canonicalizeSignature(symbol.signature) : null,
    visibility: symbol.visibility,
  }
}

// Left out for a Symbol exported under its own name alone, or not at all: `visibility` already tells
// those apart, and they hash as they would without the names. An anonymous default export's own
// name is `default`.
function canonicalizeExportNames(symbol: IRSymbol): string[] | null {
  const names = exportNames(symbol).sort(compareCodeUnit)
  const ownName = symbol.name === DEFAULT_EXPORT_QNAME ? DEFAULT_EXPORT_NAME : symbol.name
  if (names.length === 0 || (names.length === 1 && names[0] === ownName)) return null
  return names
}

function canonicalizeDecorators(
  decorators: readonly Decorator[],
): Array<{ name: string; raw: string; boundary: boolean }> {
  return [...decorators]
    .sort((a, b) => {
      if (a.name !== b.name) return a.name < b.name ? -1 : 1
      return a.line - b.line
    })
    .map((d) => ({
      name: d.name,
      raw: normalizeFingerprintString(d.raw),
      boundary: d.boundary,
    }))
}

function canonicalizeSignature(signature: Signature): ApiSignature {
  const overloads = signature.overloads ?? []
  return {
    ...canonicalizeCall(signature),
    // In source order: a call takes the first overload it matches.
    ...(overloads.length === 0 ? {} : { overloads: overloads.map(canonicalizeCall) }),
  }
}

function canonicalizeCall(signature: Signature): ApiCall {
  const canonicalizeType = (type: string) =>
    normalizeFingerprintString(typeByPosition(signature, type))
  return {
    async: signature.async,
    generator: signature.generator,
    inputs: signature.inputs.map((input) =>
      canonicalizeParameter(input, canonicalizeType(input.type)),
    ),
    outputs: signature.outputs.map(canonicalizeType),
    ...(signature.receiver === undefined
      ? {}
      : { receiver: normalizeFingerprintString(signature.receiver) }),
    throws: [...signature.throws].map(normalizeFingerprintString).sort(compareCodeUnit),
    typeParameters: signature.typeParameters.map(canonicalizeType),
  }
}

function canonicalizeParameter(input: Signature["inputs"][number], type: string): ApiParameter {
  const out: ApiParameter = { type }
  if (input.optional === true) out.optional = true
  if (input.rest === true) out.rest = true
  if (input.modifiers !== undefined && input.modifiers.length > 0) {
    out.modifiers = [...input.modifiers]
  }
  if (input.decorators !== undefined && input.decorators.length > 0) {
    out.decorators = input.decorators.map(normalizeFingerprintString).sort(compareCodeUnit)
  }
  return out
}
