import type {
  Call,
  ComponentId,
  Confidence,
  Effect,
  FieldMember,
  Symbol as IRSymbol,
  LangManifest,
  LanguageId,
  OpaqueAstNode,
  Rule,
  ShapeMember,
  SymbolCandidate,
} from "@aburi/types"
import { CoreError } from "../errors"
import { computeSymbolFingerprint, normalizeShape, ZERO_FINGERPRINT } from "../fingerprint"
import { normalizeFingerprintString } from "../fingerprint/string"
import { makeLanguageId } from "../id"
import { compareShapeMembers } from "../order"
import { normalizeRuleStrings } from "../rule-text"

export function assertIdLanguage(id: string, minter: LangManifest): void {
  const colon = id.indexOf(":")
  if (colon <= 0) {
    throw new CoreError(
      `Symbol id "${id}" does not carry a language prefix; the language plugin violated the Symbol.id contract (\`<language>:<file>#<qname>\`).`,
      { code: "scan-plugin-misconfigured", value: id },
    )
  }
  // Parsed before it is compared, so an ill-formed prefix keeps its own `invalid-language-id`.
  const language = makeLanguageId(id.slice(0, colon))
  if (language !== minter.languageId) {
    throw new CoreError(
      `Symbol id "${id}" opens with the language "${language}", but plugin "${minter.name}" declares languageId "${minter.languageId}"; a language plugin mints ids in its own language.`,
      { code: "scan-plugin-misconfigured", value: id },
    )
  }
}

export function buildDroppedSymbol(
  candidate: SymbolCandidate<OpaqueAstNode>,
  reason: string,
  language: LanguageId,
  component: ComponentId | null,
  frameworkConfidence: Confidence,
  described: readonly ShapeMember[] | null,
): IRSymbol {
  const symbol: IRSymbol = {
    id: candidate.id,
    kind: candidate.kind,
    extKind: candidate.extKind,
    name: candidate.name,
    language,
    component,
    visibility: candidate.visibility,
    decorators: [...candidate.decorators],
    signature: candidate.signature,
    rules: [],
    effects: [],
    calls: [],
    source: candidate.source,
    fingerprint: { api: ZERO_FINGERPRINT, logic: ZERO_FINGERPRINT, syntax: ZERO_FINGERPRINT },
    confidence: frameworkConfidence,
    derivedBy: [...candidate.derivedBy],
    dropped: true,
    dropReason: reason,
    ...testCodeMark(candidate),
  }
  if (described === null) return symbol
  symbol.shape = normalizeShape(described)
  symbol.fingerprint = computeSymbolFingerprint({ symbol })
  return symbol
}

export interface BuildKeptSymbolInput {
  candidate: SymbolCandidate<OpaqueAstNode>
  language: LanguageId
  component: ComponentId | null
  rules: Rule[]
  effects: Effect[]
  calls: Call[]
  middleware: readonly string[]
  normalizedAstString: string
  confidence: Confidence
  /** What the language plugin described of the declarations that are data shapes. */
  shape: readonly ShapeMember[] | null
}

export function buildKeptSymbol(input: BuildKeptSymbolInput): IRSymbol {
  const base: IRSymbol = {
    id: input.candidate.id,
    kind: input.candidate.kind,
    extKind: input.candidate.extKind,
    name: input.candidate.name,
    language: input.language,
    component: input.component,
    visibility: input.candidate.visibility,
    decorators: [...input.candidate.decorators].sort((a, b) => a.line - b.line),
    signature: input.candidate.signature,
    rules: input.rules.map(normalizeRuleStrings).sort((a, b) => a.line - b.line),
    effects: [...input.effects].sort((a, b) => (a.line ?? 0) - (b.line ?? 0)),
    calls: [...input.calls].sort((a, b) => a.line - b.line),
    ...(input.middleware.length > 0 ? { middleware: [...input.middleware] } : {}),
    source: input.candidate.source,
    fingerprint: { api: ZERO_FINGERPRINT, logic: ZERO_FINGERPRINT, syntax: ZERO_FINGERPRINT },
    confidence: input.confidence,
    derivedBy: [...input.candidate.derivedBy],
    dropped: false,
    dropReason: null,
    ...testCodeMark(input.candidate),
  }
  if (input.shape !== null) base.shape = normalizeShape(input.shape)
  const fields = input.candidate.kind === "class" ? declaredFields(input.candidate.fields) : []
  if (fields.length > 0) base.fields = fields
  base.fingerprint = computeSymbolFingerprint({
    symbol: base,
    normalizedAstString: input.normalizedAstString,
  })
  return base
}

function testCodeMark(candidate: SymbolCandidate<OpaqueAstNode>): Pick<IRSymbol, "testCode"> {
  return candidate.testCode === true ? { testCode: true } : {}
}

// A plugin outside the tree may write anything here; an entry that is not a string name beside a
// string text is left out, which only loses the evidence a rename of that member would need.
function declaredFields(written: unknown): FieldMember[] {
  if (!Array.isArray(written)) return []
  const fields: FieldMember[] = []
  for (const member of written as unknown[]) {
    if (typeof member !== "object" || member === null) continue
    const { name, text, static: isStatic } = member as Record<string, unknown>
    if (typeof name !== "string" || typeof text !== "string") continue
    const field: FieldMember = {
      name: normalizeFingerprintString(name),
      text: normalizeFingerprintString(text),
    }
    if (field.name.length === 0 || field.text.length === 0) continue
    if (isStatic === true) field.static = true
    fields.push(field)
  }
  return fields.sort(compareShapeMembers)
}
