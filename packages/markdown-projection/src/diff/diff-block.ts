import type { Effect, Symbol as IRSymbol, Signature, SymbolChange } from "@aburi/types"
import {
  confidenceBadge,
  fencedBlock,
  formatInput,
  LINE_ENDING,
  orderEffects,
  symbolIdParts,
  typeParametersText,
} from "../format"
import { changeSummary } from "./change-summary"

/** `+` the head has it, `-` the base had it, ` ` a note about the entry. */
export type Sign = "+" | "-" | " "

export interface DiffLine {
  readonly sign: Sign
  readonly label: string
  readonly text: string
  /** Where the element sits: its line, or the callees a propagated effect came through. */
  readonly where?: string
  readonly suffix?: string
}

/** What this diff did to the Symbol a call resolves to, or null where it did nothing. */
export type CalleeNotes = (id: string) => string | null

/** The widest label, so every line's text starts in one column. */
const LABEL_WIDTH = 10

export function line(sign: Sign, label: string, text: string, suffix = "", where = ""): DiffLine {
  return { sign, label, text: plain(text), where: plain(where), suffix: plain(suffix) }
}

export function note(text: string): DiffLine {
  return { sign: " ", label: "", text }
}

/** A line of a code block holds no line break; the extractor removes them from payloads too. */
function plain(text: string): string {
  return text.replace(new RegExp(`\\s*(?:${LINE_ENDING.source})\\s*`, "g"), " ")
}

export function renderLine({ sign, label, text, where = "", suffix = "" }: DiffLine): string {
  if (label === "") return `${sign} ${text}`
  const body = text === "" ? label : `${label.padEnd(LABEL_WIDTH)} ${text}`
  return `${sign} ${body}${where === "" ? "" : `  ${where}`}${suffix}`.trimEnd()
}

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
  const flags = `${signature.async ? " async" : ""}${signature.generator ? " generator" : ""}`
  return `${typeParameters}(${signature.inputs.map(formatInput).join(", ")})${outputs}${throws}${flags}`
}

export interface RuleParts {
  readonly type: string
  readonly line: number
  readonly condition?: string | null | undefined
  readonly what?: string | null | undefined
  readonly expr?: string | null | undefined
  readonly loopKind?: string | null | undefined
}

export function ruleLine(sign: Sign, rule: RuleParts): DiffLine {
  const payload = rule.condition ?? rule.what ?? rule.expr
  const loopKind =
    rule.loopKind === undefined || rule.loopKind === null ? "" : ` (${rule.loopKind})`
  return line(sign, rule.type, `${payload ?? ""}${loopKind}`.trim(), "", `L${rule.line}`)
}

export interface EffectParts {
  readonly id: string
  readonly target: string
  readonly line?: number | undefined
  readonly propagated?: boolean | undefined
  readonly derivedFrom?: readonly string[] | undefined
  readonly plugin?: string | undefined
  readonly confidence?: Effect["confidence"] | undefined
}

export function effectLine(sign: Sign, effect: EffectParts): DiffLine {
  const origin =
    effect.propagated === true
      ? `via ${(effect.derivedFrom ?? []).map(symbolName).join(", ")}`
      : `L${effect.line}`
  const plugin = effect.plugin === undefined ? "" : ` [${effect.plugin}]`
  const badge = effect.confidence === undefined ? "" : confidenceBadge(effect.confidence)
  return line(sign, "effect", `${effect.id} ${effect.target}`, `${plugin}${badge}`, origin)
}

export function symbolName(id: string): string {
  return symbolIdParts(id)?.name ?? id
}

/**
 * A resolved call says what this diff did to its callee, which is why the call matters; an
 * unresolved one has nothing to say beyond its target, so those share a line.
 */
export function callLines(
  sign: Sign,
  calls: readonly {
    readonly target: string
    readonly line: number
    readonly resolved: string | null
  }[],
  notes: CalleeNotes,
): DiffLine[] {
  const byTarget = new Map<string, { count: number; resolved: string | null }>()
  for (const call of [...calls].sort((a, b) => a.line - b.line)) {
    const seen = byTarget.get(call.target) ?? { count: 0, resolved: null }
    byTarget.set(call.target, { count: seen.count + 1, resolved: seen.resolved ?? call.resolved })
  }
  const counted = (target: string, count: number) => (count === 1 ? target : `${target} ×${count}`)
  const lines: DiffLine[] = []
  const unresolved: string[] = []
  for (const [target, { count, resolved }] of byTarget) {
    if (resolved === null) {
      unresolved.push(counted(target, count))
      continue
    }
    const said = notes(resolved)
    lines.push(line(sign, "call", counted(target, count), said === null ? "" : `  # ${said}`))
  }
  if (unresolved.length > 0)
    lines.push(line(sign, "calls", unresolved.join(", "), "  # unresolved"))
  return lines
}

/** Every part of a Symbol with one side, on lines of that side's sign. */
export function symbolLines(symbol: IRSymbol, sign: Sign, notes: CalleeNotes): DiffLine[] {
  const lines: DiffLine[] = []
  if (symbol.signature !== null && symbol.signature !== undefined) {
    lines.push(line(sign, "signature", signatureText(symbol.signature)))
  }
  for (const decorator of symbol.decorators) {
    lines.push(line(sign, decorator.boundary ? "boundary" : "decorator", `@${decorator.raw}`))
  }
  const middleware = symbol.middleware ?? []
  if (middleware.length > 0) lines.push(line(sign, "middleware", middleware.join(", ")))
  for (const rule of [...symbol.rules].sort((a, b) => a.line - b.line)) {
    lines.push(ruleLine(sign, rule))
  }
  for (const effect of orderEffects(symbol.effects)) lines.push(effectLine(sign, effect))
  lines.push(...callLines(sign, symbol.calls, notes))
  return lines
}

/** Notes keyed by both ids of a pair, since a removed call resolved to the base's. */
export function calleeNotesOf(changes: readonly SymbolChange[]): CalleeNotes {
  const byId = new Map<string, string>()
  for (const change of changes) {
    const summary = changeSummary(change)
    if ("symbol" in change) byId.set(change.symbol.id, summary)
    else {
      byId.set(change.before.id, summary)
      byId.set(change.after.id, summary)
    }
  }
  return (id) => byId.get(id) ?? null
}
