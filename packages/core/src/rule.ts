import type { Rule, RuleType } from "@aburi/types"
import { describeJsonType } from "./scan/faults"

type LoopKind = NonNullable<Rule["loopKind"]>

/**
 * What each rule type carries, as aburi.ir.v1 requires it. Where the source writes nothing for a
 * payload (a bare `raise`, `panic!()`, Go's `switch {`), the payload is the empty string.
 */
export interface RulePayloads {
  readonly guard: { readonly condition: string }
  readonly branch: { readonly condition: string }
  readonly switch: { readonly condition: string }
  readonly case: { readonly condition: string }
  readonly match: { readonly condition: string }
  readonly throw: { readonly what: string }
  readonly return: { readonly expr: string }
  readonly value: { readonly expr: string }
  readonly loop: { readonly loopKind: LoopKind; readonly condition?: string | null }
}

/** A syntax node the rule is written at; `row` counts from 0, as tree-sitter's does. */
export interface RuleSite {
  readonly startPosition: { readonly row: number }
}

export function makeRule(type: "try", at: RuleSite): Rule
export function makeRule<T extends keyof RulePayloads>(
  type: T,
  at: RuleSite,
  payload: RulePayloads[T],
): Rule
export function makeRule(
  type: RuleType,
  at: RuleSite,
  payload: Partial<Pick<Rule, "condition" | "what" | "expr" | "loopKind">> = {},
): Rule {
  return {
    type,
    line: at.startPosition.row + 1,
    condition: payload.condition ?? null,
    what: payload.what ?? null,
    expr: payload.expr ?? null,
    loopKind: payload.loopKind ?? null,
  }
}

type PayloadField = "condition" | "what" | "expr"

const PAYLOAD_FIELDS: readonly PayloadField[] = ["condition", "what", "expr"]

const REQUIRED_PAYLOAD: Readonly<Record<RuleType, PayloadField | null>> = {
  guard: "condition",
  branch: "condition",
  switch: "condition",
  case: "condition",
  match: "condition",
  throw: "what",
  return: "expr",
  value: "expr",
  loop: null,
  try: null,
}

const LOOP_KINDS: ReadonlySet<unknown> = new Set<LoopKind>(["for", "while", "do"])

/**
 * Why aburi.ir.v1 refuses `written` as a Rule: a type outside the enum, a line that is not one, a
 * payload its type requires that is not a string, or one it does not take that is not null. Null
 * when it is a Rule. A string's length is not checked: the scan cuts it.
 */
export function ruleViolation(written: unknown): string | null {
  if (typeof written !== "object" || written === null || Array.isArray(written)) {
    return `${describeJsonType(written)} where a rule belongs`
  }
  const rule = written as Record<string, unknown>
  const type = rule.type
  if (typeof type !== "string" || !Object.hasOwn(REQUIRED_PAYLOAD, type)) {
    return `type ${described(type)}, which is no rule type`
  }
  const ruleType = type as RuleType
  if (typeof rule.line !== "number" || !Number.isInteger(rule.line) || rule.line < 1) {
    return `a ${ruleType} rule with line ${described(rule.line)}, where a line number belongs`
  }
  const at = `a ${ruleType} rule at line ${rule.line}`
  const required = REQUIRED_PAYLOAD[ruleType]
  for (const field of PAYLOAD_FIELDS) {
    const value = rule[field]
    if (field === required) {
      if (typeof value !== "string")
        return `${at} whose ${field} is ${described(value)}, where a string belongs`
    } else if (ruleType === "loop" && field === "condition") {
      if (value !== null && typeof value !== "string") {
        return `${at} whose ${field} is ${described(value)}, where a string or null belongs`
      }
    } else if (value !== null) {
      return `${at} whose ${field} is ${described(value)}, where null belongs`
    }
  }
  const loopKind = rule.loopKind
  if (ruleType === "loop" ? !LOOP_KINDS.has(loopKind) : loopKind !== null) {
    const belongs = ruleType === "loop" ? `"for", "while" or "do"` : "null"
    return `${at} whose loopKind is ${described(loopKind)}, where ${belongs} belongs`
  }
  return null
}

function described(value: unknown): string {
  if (value === undefined) return "absent"
  const type = typeof value
  return type === "string" || type === "number" || type === "boolean"
    ? JSON.stringify(value)
    : describeJsonType(value)
}
