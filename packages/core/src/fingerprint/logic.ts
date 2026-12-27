import type { Effect, Symbol as IRSymbol, Rule } from "@aburi/types"
import { compareBy } from "../order"
import { hashCanonicalObject } from "./hash"
import { normalizeFingerprintString } from "./string"

/** A rule as the logic fingerprint hashes it: each field here is read, none other is. */
export interface LogicRule {
  condition: string | null
  expr: string | null
  given?: string[]
  loopKind: "for" | "while" | "do" | null
  type: string
  what: string | null
}

/** What a request a locally detected effect sends asks for, as the logic fingerprint hashes it. */
export interface LogicRequest {
  method: string
  path: string
  protocol: string
}

/** A locally detected effect as the logic fingerprint hashes it. */
export interface LogicEffect {
  clauses?: string[]
  request?: LogicRequest
  target: string
}

interface LogicInput {
  effects: LogicEffect[]
  middleware?: string[]
  rules: LogicRule[]
}

export function logicFingerprint(symbol: IRSymbol): string {
  return hashCanonicalObject(buildLogicInput(symbol))
}

/** The rule fields that classify a rule rather than say anything about the body it is in. */
const SHAPE_ONLY_RULE_FIELDS: ReadonlySet<string> = new Set([
  "type",
  "loopKind",
] satisfies (keyof LogicRule)[])

const SHARED_TEXT_RULE_TYPES: ReadonlySet<string> = new Set([
  "value",
  "loop",
  "branch",
  "propagate",
  "defer",
  "spawn",
])

/** The effects of what the platform itself gives, which any body can call. */
const PLATFORM_EFFECT = /^(?:env\.|fs\.|network\.ws$|process\.|random$|time\.)/

// An effect of the platform's has a target such as `Date`, `fs.readFile` or `process.env.NODE_ENV`,
// which unrelated bodies share as they share the language, so it is no evidence either.
// Middleware and the rules in SHARED_TEXT_RULE_TYPES are not read: one guard such as `auth` fronts
// many routes, and a declared value, a loop's header, a branch's condition, a call whose error is handed
// on or a deferred one (`true`, `const item of items`, `enabled`, `fs::read_to_string(…)?`,
// `mu.Unlock()`) recurs across unrelated declarations, so sharing one says no more about which Symbol
// a body is than sharing a rule's type does. An empty
// payload, as `todo!()` and a bare `raise` write, is shared by every body of its shape, as a null one
// is.
export function logicNamesNothing(symbol: IRSymbol): boolean {
  const input = buildLogicInput(symbol)
  return (
    symbol.effects.every(({ id }) => PLATFORM_EFFECT.test(id)) &&
    input.rules.every(
      (rule) =>
        SHARED_TEXT_RULE_TYPES.has(rule.type) ||
        Object.entries(rule).every(
          ([field, value]) => SHAPE_ONLY_RULE_FIELDS.has(field) || value === null || value === "",
        ),
    )
  )
}

// Where the logic names nothing, its text is no evidence, and how many values a declaration holds
// is none either: a constant whose value changes, or an enum that gains a member, is the Symbol it
// was. So the shape keeps each other rule's type and loop kind, and the middleware.
export function logicShapeFingerprint(symbol: IRSymbol): string {
  const input = buildLogicInput(symbol)
  const rules = input.rules
    .filter((rule) => rule.type !== "value")
    .map(({ loopKind, type }) => ({ condition: null, expr: null, loopKind, type, what: null }))
  return hashCanonicalObject({ ...input, rules })
}

function buildLogicInput(symbol: IRSymbol): LogicInput {
  const input: LogicInput = {
    effects: canonicalizeEffects(symbol.effects),
    rules: canonicalizeRules(symbol.rules),
  }
  // Left out rather than empty, so a Symbol that names no middleware hashes as it always has.
  // The names are hashed as the IR holds them, so the diff's middleware delta compares the same.
  const middleware = symbol.middleware ?? []
  if (middleware.length > 0) input.middleware = [...middleware]
  return input
}

function canonicalizeRules(rules: readonly Rule[]): LogicInput["rules"] {
  // Never re-sorted: a guard before a throw is not a throw before a guard.
  return rules.map(canonicalLogicRule)
}

export function canonicalLogicRule(r: Rule): LogicRule {
  return {
    condition: r.condition !== null ? normalizeFingerprintString(r.condition) : null,
    expr: r.expr !== null ? normalizeFingerprintString(r.expr) : null,
    // Left out rather than empty, so a rule without it hashes as it always has.
    ...(r.given === undefined ? {} : { given: r.given.map(normalizeFingerprintString) }),
    loopKind: r.loopKind ?? null,
    type: r.type,
    what: r.what !== null ? normalizeFingerprintString(r.what) : null,
  }
}

function canonicalizeEffects(effects: readonly Effect[]): LogicEffect[] {
  const local: LogicEffect[] = []
  const propagatedTargets = new Set<string>()
  for (const e of effects) {
    const target = normalizeFingerprintString(e.target)
    if (e.propagated === true) propagatedTargets.add(target)
    else local.push(canonicalLocalEffect(e))
  }
  const localTargets = new Set(local.map((e) => e.target))
  const propagated = [...propagatedTargets]
    .filter((target) => !localTargets.has(target))
    .map((target) => ({ target }))
    .sort(compareBy((e) => e.target))
  return [...local, ...propagated]
}

/**
 * A locally detected effect as `logic` reads it: its target, and the clauses it names and the
 * request it sends where its plugin reads them. `servedBy` follows the routes other Symbols declare,
 * so it is left out. Only an effect whose `propagated` is not `true` is passed: a propagated one is
 * read by its target alone.
 */
export function canonicalLocalEffect(effect: Effect): LogicEffect {
  const { clauses, request } = effect
  // Each left out rather than empty, so an effect without it hashes as it always has. Both are
  // hashed as the IR holds them, so the diff's effect delta compares the same.
  return {
    ...(clauses === undefined ? {} : { clauses: [...clauses] }),
    ...(request === undefined
      ? {}
      : { request: { method: request.method, path: request.path, protocol: request.protocol } }),
    target: normalizeFingerprintString(effect.target),
  }
}
