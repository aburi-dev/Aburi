import type {
  ChangedSourceOf,
  Effect,
  Symbol as IRSymbol,
  Signature,
  SymbolChange,
} from "@aburi/types"
import {
  clausesSuffix,
  confidenceBadge,
  type EndpointParts,
  endpointWords,
  fencedBlock,
  formatInput,
  LINE_ENDING,
  lineNumber,
  orderEffects,
  PASSED,
  type Revision,
  symbolIdParts,
  targetText,
  typeParametersText,
} from "../format"
import { changeSummary } from "./change-summary"
import { cutLine } from "./cut-line"

/** `+` the head has it, `-` the base had it. */
export type Side = "+" | "-"

export type DiffLine = { readonly kind: "note"; readonly text: string } | ElementLine

export interface ElementLine {
  readonly kind: "element"
  readonly sign: Side
  readonly label: string
  readonly text: string
  /** The element's line in the revision its sign stands for, when the line is shown. */
  readonly line: number | null
  /** The callees a propagated effect came through. */
  readonly via: string
  /** An effect's plugin and confidence badge. */
  readonly marks: string
  readonly comment: string | null
}

/** Where an element sits: its line, or the callees a propagated effect came through. */
type Origin =
  | { readonly line?: number | null; readonly via?: never }
  | { readonly via?: string; readonly line?: never }

type LineParts = Origin & {
  readonly marks?: string
  readonly comment?: string | null
}

/** What this diff did to the Symbol a call resolves to, or null where it did nothing. */
export type CalleeNotes = (id: string) => string | null

/** The widest label, so every line's text starts in one column. */
const LABEL_WIDTH = 10

export function line(sign: Side, label: string, text: string, parts: LineParts = {}): ElementLine {
  const { line: at = null, via = "", marks = "", comment = null } = parts
  return {
    kind: "element",
    sign,
    label,
    text: plain(text),
    line: at,
    via: plain(via),
    marks: plain(marks),
    comment: comment === null ? null : plain(comment),
  }
}

export function note(text: string): DiffLine {
  return { kind: "note", text }
}

export function markedChanged(element: ElementLine): ElementLine {
  const comment = element.comment === null ? "changed" : `${element.comment}; changed`
  return { ...element, comment }
}

/** A line of a code block holds no line break; the extractor removes them from payloads too. */
function plain(text: string): string {
  return text.replace(new RegExp(`\\s*(?:${LINE_ENDING.source})\\s*`, "g"), " ")
}

export function renderLine(diffLine: DiffLine): string {
  if (diffLine.kind === "note") return `  ${diffLine.text}`
  const { sign, label, text, marks, comment } = diffLine
  const where = diffLine.line === null ? diffLine.via : lineNumber(diffLine.line, revisionOf[sign])
  const body = text === "" ? label : `${label.padEnd(LABEL_WIDTH)} ${text}`
  return `${sign} ${body}${where === "" ? "" : `  ${where}`}${marks === "" ? "" : ` ${marks}`}${
    comment === null ? "" : `  # ${comment}`
  }`
}

const revisionOf: Readonly<Record<Side, Revision>> = { "+": "head", "-": "base" }

/** GitHub colours a `diff` block's lines by their first character, so the sign is the change. */
export function renderDiffBlock(lines: readonly DiffLine[]): string[] {
  if (lines.length === 0) return []
  return fencedBlock(lines.map(renderLine).join("\n"), "", "diff").split("\n")
}

export function signatureText(signature: Signature): string {
  const typeParameters =
    signature.typeParameters.length > 0 ? typeParametersText(signature.typeParameters) : ""
  const outputs = signature.outputs.length > 0 ? `: ${signature.outputs.join(" | ")}` : ""
  const throws = signature.throws.length > 0 ? ` throws ${signature.throws.join(", ")}` : ""
  const receiver = signature.receiver === undefined ? "" : ` receiver ${signature.receiver}`
  const flags = `${signature.async ? " async" : ""}${signature.generator ? " generator" : ""}`
  return `${typeParameters}(${signature.inputs.map(formatInput).join(", ")})${outputs}${throws}${receiver}${flags}`
}

export interface RuleParts {
  readonly type: string
  readonly line: number
  readonly condition?: string | null | undefined
  readonly what?: string | null | undefined
  readonly expr?: string | null | undefined
  readonly loopKind?: string | null | undefined
  readonly given?: readonly string[] | undefined
}

export function ruleLine(sign: Side, rule: RuleParts): ElementLine {
  const payload = rule.condition ?? rule.what ?? rule.expr
  const loopKind =
    rule.loopKind === undefined || rule.loopKind === null ? "" : ` (${rule.loopKind})`
  const given = (rule.given ?? []).length === 0 ? "" : ` given ${(rule.given ?? []).join("; ")}`
  return line(sign, rule.type, `${payload ?? ""}${loopKind}${given}`.trim(), { line: rule.line })
}

export interface EffectParts {
  readonly id: string
  readonly target: string
  readonly request?: EndpointParts | undefined
  readonly clauses?: readonly string[] | undefined
  readonly line?: number | undefined
  readonly propagated?: boolean | undefined
  readonly derivedFrom?: readonly string[] | undefined
  readonly plugin?: string | undefined
  readonly confidence?: Effect["confidence"] | undefined
}

export function effectLine(sign: Side, effect: EffectParts): ElementLine {
  const origin =
    effect.propagated === true
      ? { via: `via ${(effect.derivedFrom ?? []).map(symbolName).join(", ")}` }
      : { line: effect.line ?? null }
  const plugin = effect.plugin === undefined ? "" : `[${effect.plugin}]`
  const badge = effect.confidence === undefined ? "" : confidenceBadge(effect.confidence).trim()
  const marks = [plugin, badge].filter((mark) => mark !== "").join(" ")
  return line(sign, "effect", effectText(effect), { ...origin, marks })
}

export function effectText(effect: EffectParts): string {
  const sent = effect.request === undefined ? "" : ` → ${endpointWords(effect.request)}`
  return `${effect.id} ${effect.target}${clausesSuffix(effect.clauses)}${sent}`
}

export function symbolName(id: string): string {
  return symbolIdParts(id)?.name ?? id
}

/**
 * A resolved call says what this diff did to its callee, which is why the call matters; an
 * unresolved one has nothing to say beyond its target, so those share a line. Calls are told apart
 * by what they resolve to as well as by their target, so a note is only ever its own callee's.
 */
export function callLines(
  sign: Side,
  calls: readonly {
    readonly target: string
    readonly line: number
    readonly resolved: string | null
    readonly passed?: boolean | undefined
  }[],
  notes: CalleeNotes,
): ElementLine[] {
  const groups = new Map<
    string,
    { target: string; resolved: string | null; passed: boolean; count: number }
  >()
  for (const call of [...calls].sort((a, b) => a.line - b.line)) {
    const target = targetText(call.target)
    const passed = call.passed === true
    const key = JSON.stringify([target, call.resolved, passed])
    const group = groups.get(key) ?? { target, resolved: call.resolved, passed, count: 0 }
    groups.set(key, { ...group, count: group.count + 1 })
  }
  const counted = (target: string, count: number) => (count === 1 ? target : `${target} ×${count}`)
  const lines: ElementLine[] = []
  const unresolved: string[] = []
  for (const { target, resolved, passed, count } of groups.values()) {
    if (resolved === null) unresolved.push(counted(target, count))
    else {
      const said = [notes(resolved), passed ? PASSED : null].filter((words) => words !== null)
      const comment = said.length === 0 ? null : said.join(", ")
      lines.push(line(sign, "call", counted(target, count), { comment }))
    }
  }
  if (unresolved.length > 0) {
    lines.push(line(sign, "calls", unresolved.join(", "), { comment: "unresolved" }))
  }
  return lines
}

/** Every part of a Symbol with one side, on lines of that side's sign. */
export function symbolLines(symbol: IRSymbol, sign: Side, notes: CalleeNotes): ElementLine[] {
  const lines: ElementLine[] = []
  if (symbol.signature !== null && symbol.signature !== undefined) {
    lines.push(line(sign, "signature", signatureText(symbol.signature)))
    for (const overload of symbol.signature.overloads ?? []) {
      lines.push(line(sign, "overload", signatureText(overload)))
    }
  }
  for (const decorator of symbol.decorators) {
    lines.push(line(sign, decorator.boundary ? "boundary" : "decorator", `@${decorator.raw}`))
  }
  const middleware = symbol.middleware ?? []
  if (middleware.length > 0) lines.push(line(sign, "middleware", middlewareText(middleware)))
  for (const rule of [...symbol.rules].sort((a, b) => a.line - b.line)) {
    lines.push(ruleLine(sign, rule))
  }
  for (const effect of orderEffects(symbol.effects)) lines.push(effectLine(sign, effect))
  lines.push(...callLines(sign, symbol.calls, notes))
  return lines
}

/** A factory's name holds the options it is handed, which can be a whole schema. */
export function middlewareText(names: readonly string[]): string {
  return names.map((name) => cutLine(name)).join(", ")
}

/** Notes keyed by both ids of a pair, since a removed call resolved to the base's. */
export function calleeNotesOf(
  changes: readonly SymbolChange[],
  sourceOf: ChangedSourceOf,
): CalleeNotes {
  const byId = new Map<string, string>()
  for (const change of changes) {
    const summary = changeSummary(change, sourceOf)
    if ("symbol" in change) byId.set(change.symbol.id, summary)
    else {
      byId.set(change.before.id, summary)
      byId.set(change.after.id, summary)
    }
  }
  return (id) => byId.get(id) ?? null
}
