import {
  type ArrayDelta,
  type Confidence,
  type Effect,
  lastSegment,
  type MiddlewareDelta,
  type ShapeDelta,
  type Signature,
  type SignatureDelta,
} from "@aburi/types"
import { compareStrings, type EndpointParts, formatInput, typeParametersText } from "../format"
import {
  type CalleeNotes,
  callLines,
  type DiffLine,
  type ElementLine,
  effectLine,
  effectText,
  line,
  markedChanged,
  note,
  renderDiffBlock,
  renderLine,
  ruleLine,
  type Side,
  signatureText,
  symbolName,
} from "./diff-block"
import type { ChangedEntry } from "./partition"
import { routeDeltaLines } from "./routes"

type FingerprintAxis = "api" | "logic" | "syntax" | "shape"

const AXIS_NAMES: Readonly<Record<FingerprintAxis, string>> = {
  api: "API",
  logic: "logic",
  syntax: "syntax",
  shape: "members",
}

/** Appends lines, and counts the axes given as explained when it appended any. */
type Explaining = (axes: readonly FingerprintAxis[], append: () => void) => void

// The syntax string is the language plugin's: what this module can count on it holding is the
// body, which writes the rules, the effects and calls made there and the middleware a registration
// names, and the parameter list, which writes the inputs.
const API: readonly FingerprintAxis[] = ["api"]
const API_AND_SYNTAX: readonly FingerprintAxis[] = ["api", "syntax"]
const LOGIC_AND_SYNTAX: readonly FingerprintAxis[] = ["logic", "syntax"]
const SYNTAX: readonly FingerprintAxis[] = ["syntax"]
const SHAPE: readonly FingerprintAxis[] = ["shape"]
// A kept Symbol's members are those of the interfaces merged into it, whose text its syntax
// string holds.
const SHAPE_AND_SYNTAX: readonly FingerprintAxis[] = ["shape", "syntax"]
const NO_AXIS: readonly FingerprintAxis[] = []

export function renderDeltaBody(change: ChangedEntry, notes: CalleeNotes): string[] {
  return renderDiffBlock(deltaLines(change, notes))
}

export function deltaLines(change: ChangedEntry, notes: CalleeNotes): DiffLine[] {
  const { delta, before, after } = change
  const lines: DiffLine[] = []
  const explained = new Set<FingerprintAxis>()
  const explaining: Explaining = (axes, append) => {
    const count = lines.length
    append()
    if (lines.length > count) for (const axis of axes) explained.add(axis)
  }
  const pair = (label: string, was: string | null, now: string | null) => {
    if (was !== null) lines.push(line("-", label, was))
    if (now !== null) lines.push(line("+", label, now))
  }

  // Only the last segment reaches the api fingerprint, so the name line explains it only when that
  // segment changed.
  explaining(lastSegment(before.name) === lastSegment(after.name) ? NO_AXIS : API, () => {
    if (before.name !== after.name) pair("name", before.name, after.name)
  })
  // A Symbol of another kind is another declaration, which the syntax string describes anew.
  explaining(API_AND_SYNTAX, () => {
    if (before.kind !== after.kind) pair("kind", before.kind, after.kind)
  })
  explaining(API, () => {
    if (before.extKind !== after.extKind) pair("extKind", before.extKind, after.extKind)
  })
  // No fingerprint reads the routes: what they are derived from has lines of its own.
  lines.push(...routeDeltaLines(before, after))
  appendSignatureDelta(
    lines,
    delta.signature ?? null,
    [before.signature, after.signature],
    explaining,
  )
  explaining(API, () => {
    appendElements(lines, delta.decorators, DECORATORS)
  })
  explaining(API, () => {
    if (!onlyOwnNameRenamed(delta.exportedAs, before.name, after.name)) {
      for (const name of strings(delta.exportedAs?.removed ?? []))
        lines.push(line("-", "export", name))
      for (const name of strings(delta.exportedAs?.added ?? []))
        lines.push(line("+", "export", name))
    }
  })
  explaining(after.dropped ? SHAPE : SHAPE_AND_SYNTAX, () => {
    appendShapeDelta(lines, delta.shape, [before.shape !== undefined, after.shape !== undefined])
  })
  explaining(LOGIC_AND_SYNTAX, () => {
    appendMiddlewareDelta(lines, delta.middleware, [
      before.middleware ?? [],
      after.middleware ?? [],
    ])
    appendElements(lines, delta.rules, RULES)
    for (const { was, now } of readMoves(delta.rulesMoved ?? [])) {
      lines.push(
        { ...ruleLine("-", was), comment: "order" },
        { ...ruleLine("+", now), comment: "order" },
      )
    }
  })
  explaining(effectAxes(before.effects, after.effects), () => {
    appendElements(lines, delta.effects, EFFECTS)
    if (delta.effectsReordered === true) {
      lines.push(line("-", "effects", localEffectOrder(before.effects), { comment: "order" }))
      lines.push(line("+", "effects", localEffectOrder(after.effects), { comment: "order" }))
    }
  })
  explaining(SYNTAX, () => {
    lines.push(...callLines("-", readAll(delta.calls?.removed ?? [], CALLS), notes))
  })
  // A modified call differs only in what it resolves to, which no fingerprint reads.
  appendModified(lines, delta.calls, CALLS)
  explaining(SYNTAX, () => {
    lines.push(...callLines("+", readAll(delta.calls?.added ?? [], CALLS), notes))
  })
  if (delta.componentChanged) pair("component", before.component ?? null, after.component ?? null)
  explaining(API, () => {
    if (delta.visibilityChanged) pair("visibility", before.visibility, after.visibility)
  })
  if (delta.confidenceChanged === true) pair("confidence", before.confidence, after.confidence)
  for (const axis of ["api", "logic", "syntax", "shape"] as const) {
    const flagged = {
      api: delta.apiChanged,
      logic: delta.logicChanged,
      syntax: delta.syntaxChanged,
      shape: delta.shapeChanged === true,
    }
    if (flagged[axis] && !explained.has(axis)) {
      lines.push(
        note(`${AXIS_NAMES[axis]} fingerprint changed; no field-level detail was recorded`),
      )
    }
  }
  return lines
}

function appendShapeDelta(
  lines: DiffLine[],
  shape: ShapeDelta | undefined,
  [described, describes]: readonly [before: boolean, after: boolean],
): void {
  if (shape === undefined) return
  for (const member of shape.removed) lines.push(line("-", "member", member.text))
  for (const member of shape.modified) {
    lines.push(line("-", "member", member.before))
    lines.push(line("+", "member", member.after))
  }
  for (const member of shape.added) lines.push(line("+", "member", member.text))
  if (!described && shape.added.length > 0) {
    lines.push(note("the base records no members, so each shows as added"))
  }
  if (!describes && shape.removed.length > 0) {
    lines.push(note("the head records no members, so each shows as removed"))
  }
}

// The name line already says it, and it alone decides whether a name change explains the API flag.
function onlyOwnNameRenamed(
  exportedAs: ArrayDelta | undefined,
  before: string,
  after: string,
): boolean {
  if (exportedAs === undefined) return false
  const { added, removed } = exportedAs
  return added.length === 1 && added[0] === after && removed.length === 1 && removed[0] === before
}

type SignatureSides = readonly [
  before: Signature | null | undefined,
  after: Signature | null | undefined,
]

// Of a signature, the parameter list and each overload are in the syntax string; a return type, a
// type parameter, `async`, `*` and a `@throws` tag sit outside it, and a thrown value in the body
// is a rule.
function appendSignatureDelta(
  lines: DiffLine[],
  sig: SignatureDelta | null,
  [before, after]: SignatureSides,
  explaining: Explaining,
): void {
  if (sig === null) return
  explaining(API, () => {
    const removed = strings(sig.outputs.removed)
    const added = strings(sig.outputs.added)
    if (removed.length > 0) lines.push(line("-", "returns", removed.join(" | ")))
    if (added.length > 0) lines.push(line("+", "returns", added.join(" | ")))
    for (const output of strings(sig.outputs.modified)) {
      lines.push(markedChanged(line("+", "returns", output)))
    }
    for (const thrown of strings(sig.throws.removed)) lines.push(line("-", "throws", thrown))
    for (const thrown of strings(sig.throws.modified)) {
      lines.push(markedChanged(line("+", "throws", thrown)))
    }
    for (const thrown of strings(sig.throws.added)) lines.push(line("+", "throws", thrown))
  })
  explaining(API_AND_SYNTAX, () => {
    appendElements(
      lines,
      sig.inputs,
      inputsIn(sig.inputs, before?.inputs ?? [], after?.inputs ?? []),
    )
    appendOverloadsDelta(lines, sig.overloads, [before?.overloads ?? [], after?.overloads ?? []])
  })
  explaining(API, () => {
    for (const flag of ["async", "generator"] as const) {
      if (!(flag === "async" ? sig.asyncChanged : sig.generatorChanged)) continue
      if (before?.[flag] === true) lines.push(line("-", flag, ""))
      if (after?.[flag] === true) lines.push(line("+", flag, ""))
    }
    if (sig.typeParametersChanged) {
      for (const [sign, side] of [
        ["-", before],
        ["+", after],
      ] as const) {
        const typeParameters = side?.typeParameters ?? []
        if (typeParameters.length > 0) {
          lines.push(line(sign, "generics", typeParametersText(typeParameters)))
        }
      }
    }
  })
}

function appendOverloadsDelta(
  lines: DiffLine[],
  delta: SignatureDelta["overloads"],
  [before, after]: readonly [before: readonly Signature[], after: readonly Signature[]],
): void {
  if (delta === undefined) return
  for (const overload of delta.removed) lines.push(line("-", "overload", signatureText(overload)))
  for (const overload of delta.added) lines.push(line("+", "overload", signatureText(overload)))
  if (delta.reordered) {
    lines.push(line("-", "overloads", overloadOrder(before), { comment: "order" }))
    lines.push(line("+", "overloads", overloadOrder(after), { comment: "order" }))
  }
}

function overloadOrder(overloads: readonly Signature[]): string {
  return overloads.map(signatureText).join("; ")
}

function appendMiddlewareDelta(
  lines: DiffLine[],
  delta: MiddlewareDelta | undefined,
  [before, after]: readonly [before: readonly string[], after: readonly string[]],
): void {
  if (delta === undefined) return
  for (const name of strings(delta.removed)) lines.push(line("-", "middleware", name))
  for (const name of strings(delta.added)) lines.push(line("+", "middleware", name))
  if (delta.reordered) {
    lines.push(line("-", "middleware", before.join(", "), { comment: "order" }))
    lines.push(line("+", "middleware", after.join(", "), { comment: "order" }))
  }
}

function localEffectOrder(effects: readonly Effect[]): string {
  return effects
    .filter((effect) => effect.propagated !== true)
    .map(effectText)
    .join(", ")
}

function strings(values: readonly unknown[]): string[] {
  return values.filter((v): v is string => typeof v === "string")
}

/** An array's removed elements, then each modified one beside its base, then the added ones. */
function appendElements<T>(
  lines: DiffLine[],
  delta: ArrayDelta | undefined,
  elements: DeltaElements<T>,
): void {
  if (delta === undefined) return
  for (const item of readAll(delta.removed, elements)) lines.push(elements.line("-", item))
  appendModified(lines, delta, elements)
  for (const item of readAll(delta.added, elements)) lines.push(elements.line("+", item))
}

function appendModified<T>(
  lines: DiffLine[],
  delta: ArrayDelta | undefined,
  elements: DeltaElements<T>,
): void {
  for (const { item, now, base } of modifiedLines(delta, elements)) {
    if (base === null) lines.push(elements.changedLine?.(item) ?? markedChanged(now))
    else lines.push(base.line, now)
  }
}

interface ModifiedLines<T> {
  readonly item: T
  readonly now: ElementLine
  /** The base element and its line, where the entry sets one above `now`. */
  readonly base: { readonly item: T; readonly line: ElementLine } | null
}

function modifiedLines<T>(
  delta: ArrayDelta | undefined,
  elements: DeltaElements<T>,
): ModifiedLines<T>[] {
  return (delta?.modified ?? []).flatMap((head, index) => {
    const item = elements.read(head)
    if (item === null) return []
    const now = elements.line("+", item)
    const was = elements.read(delta?.modifiedFrom?.[index])
    if (was === null) return [{ item, now, base: null }]
    const base = { item: was, line: elements.line("-", was) }
    // A base that reads like the head says nothing a reader could see, as with a line break.
    const readsAlike = renderLine({ ...base.line, sign: now.sign }) === renderLine(now)
    return [{ item, now, base: readsAlike ? null : base }]
  })
}

/**
 * The effects rows explain what the logic fingerprint reads of the effects where it differs: the
 * targets of those detected in the body and the requests they send, in call order, which the
 * syntax string writes too, then the other propagated targets, each once. An id, a plugin, a
 * confidence, a source or the Symbols serving a request are read by neither.
 */
function effectAxes(
  before: readonly Effect[],
  after: readonly Effect[],
): readonly FingerprintAxis[] {
  if (!sameStrings(localEffects(before), localEffects(after))) return LOGIC_AND_SYNTAX
  return sameStrings(propagatedTargets(before), propagatedTargets(after)) ? NO_AXIS : ["logic"]
}

function localEffects(effects: readonly Effect[]): string[] {
  return effects
    .filter((effect) => effect.propagated !== true)
    .map(({ target, request }) =>
      JSON.stringify([target, request?.protocol, request?.method, request?.path]),
    )
}

function propagatedTargets(effects: readonly Effect[]): string[] {
  const own = new Set(
    effects.flatMap((effect) => (effect.propagated === true ? [] : [effect.target])),
  )
  const propagated = effects.flatMap((effect) =>
    effect.propagated === true && !own.has(effect.target) ? [effect.target] : [],
  )
  return [...new Set(propagated)].sort(compareStrings)
}

/** How one delta array's elements read. */
interface DeltaElements<T> {
  read(value: unknown): T | null
  line(sign: Side, item: T): ElementLine
  /**
   * A modified element's line where no base line is written above it (none recorded, unreadable, or
   * reading like the head); by default, marked changed.
   */
  changedLine?(item: T): ElementLine
}

function readMoves(moves: readonly unknown[]): { was: RuleLike; now: RuleLike }[] {
  return moves.flatMap((move) => {
    if (!isRecord(move)) return []
    const was = asRuleLike(move.before)
    const now = asRuleLike(move.after)
    return was === null || now === null ? [] : [{ was, now }]
  })
}

function readAll<T>(values: readonly unknown[], elements: DeltaElements<T>): T[] {
  return values.flatMap((value) => {
    const item = elements.read(value)
    return item === null ? [] : [item]
  })
}

interface DecoratorLike {
  name: string
  qualifier: string | undefined
  raw: string | undefined
}

const DECORATORS: DeltaElements<DecoratorLike> = {
  read: asDecoratorLike,
  line: (sign, d) => line(sign, "decorator", `@${d.raw ?? qualifiedName(d)}`),
}

function qualifiedName(d: DecoratorLike): string {
  return d.qualifier === undefined ? d.name : `${d.qualifier}.${d.name}`
}

interface RuleLike {
  type: string
  line: number
  condition: string | undefined
  what: string | undefined
  expr: string | undefined
  loopKind: string | undefined
}

const RULES: DeltaElements<RuleLike> = {
  read: asRuleLike,
  line: ruleLine,
}

interface EffectLike {
  id: string
  target: string
  request: EndpointParts | undefined
  line: number | undefined
  propagated: boolean | undefined
  derivedFrom: readonly string[] | undefined
  plugin: string | undefined
  confidence: Confidence | undefined
}

const EFFECTS: DeltaElements<EffectLike> = {
  read: asEffectLike,
  line: effectLine,
}

interface CallLike {
  target: string
  line: number
  resolved: string | null
}

const CALLS: DeltaElements<CallLike> = {
  read: asCallLike,
  // What a call resolves to is all a modified one can differ in, so that is what its line says.
  line: (sign, c) => line(sign, "call", c.target, { comment: resolution(c) }),
  changedLine: (c) => line("+", "call", c.target, { comment: `now ${resolution(c)}` }),
}

/**
 * The calls `change`'s entry writes as gained and as lost. A modified call counts only where its
 * base line is printed: otherwise the entry does not say which callee it left, or, when both read
 * alike, which file either is in.
 */
export function writtenCalls(change: ChangedEntry): {
  readonly gained: readonly { readonly resolved: string | null }[]
  readonly lost: readonly { readonly resolved: string | null }[]
} {
  const { calls } = change.delta
  if (calls === undefined) return { gained: [], lost: [] }
  const paired = modifiedLines(calls, CALLS).flatMap(({ item, base }) =>
    base === null ? [] : [{ now: item, was: base.item }],
  )
  return {
    gained: [...readAll(calls.added, CALLS), ...paired.map(({ now }) => now)],
    lost: [...readAll(calls.removed, CALLS), ...paired.map(({ was }) => was)],
  }
}

function resolution(call: CallLike): string {
  return call.resolved === null ? "unresolved" : `resolves to ${symbolName(call.resolved)}`
}

interface InputLike {
  name: string
  written: string
}

const INPUTS: DeltaElements<InputLike> = {
  read: asInputLike,
  line: (sign, i) => line(sign, "param", i.written),
}

/**
 * `INPUTS`, with an added or removed input that shifts the ones after it naming the one it stands
 * before: a caller that passes its arguments in order has to follow.
 */
function inputsIn(
  delta: ArrayDelta,
  before: Signature["inputs"],
  after: Signature["inputs"],
): DeltaElements<InputLike> {
  const was = placesOf(before, readAll(delta.removed, INPUTS))
  const now = placesOf(after, readAll(delta.added, INPUTS))
  const shifted = (paired: number): boolean => was.paired[paired] !== now.paired[paired]
  return {
    ...INPUTS,
    line: (sign, input) => {
      const { inputs, paired, unpaired } = sign === "-" ? was : now
      const at = unpaired.get(input.written)
      const next = at === undefined ? -1 : paired.findIndex((index) => index > at)
      const follower = next !== -1 && shifted(next) ? inputs[paired[next] ?? -1] : undefined
      const comment = follower === undefined ? null : `before ${follower.name}`
      return line(sign, "param", input.written, { comment })
    },
  }
}

interface InputPlaces {
  readonly inputs: Signature["inputs"]
  /** The positions of the inputs both sides hold, which pair in order. */
  readonly paired: readonly number[]
  readonly unpaired: ReadonlyMap<string, number>
}

/** `onlyHere` lists the inputs the other side does not hold, in the order `inputs` has them. */
function placesOf(inputs: Signature["inputs"], onlyHere: readonly InputLike[]): InputPlaces {
  const paired: number[] = []
  const unpaired = new Map<string, number>()
  let next = 0
  for (const [index, input] of inputs.entries()) {
    const written = formatInput(input)
    if (written !== onlyHere[next]?.written) {
      paired.push(index)
      continue
    }
    unpaired.set(written, index)
    next++
  }
  return { inputs, paired, unpaired }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function stringsOf(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.every((item): item is string => typeof item === "string") ? value : undefined
}

function sameStrings(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

function isConfidence(value: unknown): value is Confidence {
  return value === "high" || value === "medium" || value === "low"
}

function asDecoratorLike(value: unknown): DecoratorLike | null {
  if (!isRecord(value)) return null
  const { name, qualifier, raw } = value
  if (typeof name !== "string") return null
  return {
    name,
    // Empty is as malformed as absent, and would print `@.Post`.
    qualifier: typeof qualifier === "string" && qualifier !== "" ? qualifier : undefined,
    raw: typeof raw === "string" ? raw : undefined,
  }
}

function asRuleLike(value: unknown): RuleLike | null {
  if (!isRecord(value)) return null
  const type = value.type
  const line = value.line
  if (typeof type !== "string" || typeof line !== "number") return null
  const readOptional = (key: "condition" | "what" | "expr" | "loopKind"): string | undefined => {
    const v = value[key]
    return typeof v === "string" ? v : undefined
  }
  return {
    type,
    line,
    condition: readOptional("condition"),
    what: readOptional("what"),
    expr: readOptional("expr"),
    loopKind: readOptional("loopKind"),
  }
}

function asEffectLike(value: unknown): EffectLike | null {
  if (!isRecord(value)) return null
  const { id, target, request, line, propagated, derivedFrom, plugin, confidence } = value
  if (typeof id !== "string" || typeof target !== "string") return null
  if (line !== undefined && typeof line !== "number") return null
  if (propagated !== undefined && typeof propagated !== "boolean") return null
  if (derivedFrom !== undefined && stringsOf(derivedFrom) === undefined) return null
  if (propagated !== true && line === undefined) return null
  if (propagated === true && (stringsOf(derivedFrom) ?? []).length === 0) return null
  const endpoint = request === undefined ? undefined : asEndpointParts(request)
  if (endpoint === null) return null
  return {
    id,
    target,
    request: endpoint,
    line,
    propagated,
    derivedFrom: stringsOf(derivedFrom),
    plugin: typeof plugin === "string" ? plugin : undefined,
    confidence: isConfidence(confidence) ? confidence : undefined,
  }
}

function asEndpointParts(value: unknown): EndpointParts | null {
  if (!isRecord(value)) return null
  const { protocol, method, path } = value
  if (typeof protocol !== "string" || typeof method !== "string" || typeof path !== "string") {
    return null
  }
  return { protocol, method, path }
}

function asCallLike(value: unknown): CallLike | null {
  if (!isRecord(value)) return null
  const { target, line, resolved } = value
  if (typeof target !== "string" || typeof line !== "number") return null
  return { target, line, resolved: typeof resolved === "string" ? resolved : null }
}

function asInputLike(value: unknown): InputLike | null {
  if (!isRecord(value)) return null
  const { name, type, optional, rest, modifiers, decorators } = value
  if (typeof name !== "string" || typeof type !== "string") return null
  return {
    name,
    written: formatInput({
      name,
      type,
      optional: optional === true,
      rest: rest === true,
      modifiers: stringsOf(modifiers),
      decorators: stringsOf(decorators),
    }),
  }
}
