import type { Rule, RuleType } from "@aburi/types"
import { describeJsonType } from "./scan/faults"

export type LoopKind = NonNullable<Rule["loopKind"]>

/** The rule types whose payload is a `condition`. */
export type ConditionRuleType = Extract<RuleType, "guard" | "branch" | "switch" | "case" | "match">

/** The rule types whose payload is an `expr`. */
export type ExpressionRuleType = Extract<
  RuleType,
  "return" | "value" | "propagate" | "defer" | "spawn"
>

type PayloadField = "condition" | "what" | "expr" | "loopKind"

type PayloadFieldOf<T extends RuleType> = T extends ConditionRuleType
  ? "condition"
  : T extends "throw"
    ? "what"
    : T extends ExpressionRuleType
      ? "expr"
      : T extends "loop"
        ? "loopKind"
        : null

// Typed by the overloads' groups, so a rule type the schema adds, or one moved between groups,
// does not compile until both agree.
const PAYLOAD_FIELD: { readonly [T in RuleType]: PayloadFieldOf<T> } = {
  guard: "condition",
  branch: "condition",
  switch: "condition",
  case: "condition",
  match: "condition",
  throw: "what",
  return: "expr",
  value: "expr",
  propagate: "expr",
  defer: "expr",
  spawn: "expr",
  loop: "loopKind",
  try: null,
}

/** A syntax node the rule is written at; `row` counts from 0, as tree-sitter's does. */
export interface RuleSite {
  readonly startPosition: { readonly row: number }
}

/**
 * A rule of `type` at `at`, carrying the payload its type takes and `null` in every other field.
 * Where the source writes nothing for the payload (a bare `raise`, `panic!()`, Go's `switch {`),
 * it is the empty string. A loop's header is `null` where it has none. `given` is what the names in
 * the condition hold, left out where it is empty.
 */
export function makeRule(
  type: ConditionRuleType,
  at: RuleSite,
  payload: { readonly condition: string; readonly given?: readonly string[] },
): Rule
export function makeRule(type: "throw", at: RuleSite, payload: { readonly what: string }): Rule
export function makeRule(
  type: ExpressionRuleType,
  at: RuleSite,
  payload: { readonly expr: string },
): Rule
export function makeRule(
  type: "loop",
  at: RuleSite,
  payload: {
    readonly loopKind: LoopKind
    readonly condition?: string | null
    readonly given?: readonly string[]
  },
): Rule
export function makeRule(type: "try", at: RuleSite): Rule
export function makeRule(
  type: RuleType,
  at: RuleSite,
  payload: Partial<Pick<Rule, PayloadField>> & { readonly given?: readonly string[] } = {},
): Rule {
  const field = PAYLOAD_FIELD[type]
  const given = payload.given ?? []
  return {
    type,
    line: at.startPosition.row + 1,
    condition: field === "condition" || type === "loop" ? (payload.condition ?? null) : null,
    what: field === "what" ? (payload.what ?? null) : null,
    expr: field === "expr" ? (payload.expr ?? null) : null,
    loopKind: field === "loopKind" ? (payload.loopKind ?? null) : null,
    ...(given.length === 0 ? {} : { given: [...given] }),
  }
}

const RULE_KEYS: ReadonlySet<string> = new Set<keyof Rule>([
  "type",
  "line",
  "condition",
  "what",
  "expr",
  "loopKind",
  "given",
])

const TEXT_FIELDS = ["condition", "what", "expr"] as const

const LOOP_KINDS: ReadonlySet<unknown> = new Set<LoopKind>(["for", "while", "do"])

/**
 * Why aburi.ir.v1 refuses `written` as a Rule: a key no rule has, a type outside the enum, a line
 * that is not one, a payload its type requires that is not a string, a loop's header that is
 * neither a string nor null, a loop kind outside the enum, a field its type does not take that
 * is not null, or a `given` that is not a list of texts beside a condition. Null when the schema
 * accepts it. A string's length is not checked: the scan cuts it.
 */
export function ruleViolation(written: unknown): string | null {
  if (typeof written !== "object" || written === null || Array.isArray(written)) {
    return `${described(written)} where a rule belongs`
  }
  const rule = written as Record<string, unknown>
  const type = rule.type
  if (typeof type !== "string" || !Object.hasOwn(PAYLOAD_FIELD, type)) {
    return `a rule of type ${described(type)}, which is no rule type`
  }
  const ruleType = type as RuleType
  if (typeof rule.line !== "number" || !Number.isInteger(rule.line) || rule.line < 1) {
    return `a ${ruleType} rule with line ${described(rule.line)}, where a line number belongs`
  }
  const at = `a ${ruleType} rule at line ${rule.line}`
  const unknown = Object.keys(rule).find((key) => !RULE_KEYS.has(key))
  if (unknown !== undefined) {
    return `${at} with the key ${JSON.stringify(unknown)}, which no rule has`
  }
  const required = PAYLOAD_FIELD[ruleType]
  for (const field of TEXT_FIELDS) {
    const value = rule[field]
    if (field === required) {
      if (typeof value !== "string") return wrongField(at, field, value, "a string")
    } else if (ruleType === "loop" && field === "condition") {
      if (value !== null && typeof value !== "string") {
        return wrongField(at, field, value, "a string or null")
      }
    } else if (value !== null) {
      return wrongField(at, field, value, "null")
    }
  }
  const loopKind = rule.loopKind
  if (required === "loopKind") {
    if (!LOOP_KINDS.has(loopKind)) {
      return wrongField(at, "loopKind", loopKind, `"for", "while" or "do"`)
    }
  } else if (loopKind !== null) {
    return wrongField(at, "loopKind", loopKind, "null")
  }
  return givenViolation(rule, at)
}

function givenViolation(rule: Record<string, unknown>, at: string): string | null {
  if (!Object.hasOwn(rule, "given")) return null
  const { given } = rule
  if (typeof rule.condition !== "string") return `${at} with given, and no condition that reads it`
  if (!Array.isArray(given)) return wrongField(at, "given", given, "a list of texts")
  if (given.length === 0) return `${at} whose given is empty, where a text belongs`
  const wrong = given.findIndex((text) => typeof text !== "string" || text.trim() === "")
  return wrong < 0 ? null : wrongField(at, `given[${wrong}]`, given[wrong], "a text")
}

function wrongField(at: string, field: string, value: unknown, belongs: string): string {
  return `${at} whose ${field} is ${described(value)}, where ${belongs} belongs`
}

function described(value: unknown): string {
  if (value === undefined) return "absent"
  const type = typeof value
  return type === "string" || type === "number" || type === "boolean"
    ? JSON.stringify(value)
    : describeJsonType(value)
}
