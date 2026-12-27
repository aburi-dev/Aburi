import {
  type ArrayDelta,
  type ChangedLine,
  type ChangedSource,
  type ChangedSourceOf,
  type Confidence,
  type Effect,
  lastSegment,
  logicChangedOnlyByRenames,
  type MiddlewareDelta,
  type ShapeDelta,
  type Signature,
  type SignatureDelta,
  type SymbolChanged,
  type SymbolDelta,
  type SymbolMovedChanged,
} from "@aburi/types"
import {
  compareStrings,
  counted,
  type EndpointParts,
  formatInput,
  inlineCode,
  joinWithAnd,
  targetText,
  typeParametersText,
} from "../format"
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

export function renderDeltaBody(
  change: ChangedEntry,
  notes: CalleeNotes,
  changedSource: ChangedSource | null,
): string[] {
  return renderDiffBlock(deltaLines(change, notes, changedSource))
}

export function deltaLines(
  change: ChangedEntry,
  notes: CalleeNotes,
  changedSource: ChangedSource | null = null,
): DiffLine[] {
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
  if (!(after.dropped && changesDecorators(delta.shape))) {
    explaining(API, () => {
      appendElements(lines, delta.decorators, DECORATORS)
    })
  }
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
      const [was, now] = localEffectOrders(before.effects, after.effects)
      lines.push(line("-", "effects", was, { comment: "order" }))
      lines.push(line("+", "effects", now, { comment: "order" }))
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
  // The other lines are what was extracted, so an edit they do not explain is shown as it is written.
  if (delta.syntaxChanged && (isOtherCode(delta) || !explained.has("syntax"))) {
    explaining(SYNTAX, () => appendChangedSource(lines, changedSource))
  }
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

/** Whether a change moved nothing the fingerprints read but the syntax, renames aside. */
function isOtherCode(delta: SymbolDelta): boolean {
  return (
    delta.syntaxChanged &&
    !delta.apiChanged &&
    (!delta.logicChanged || logicChangedOnlyByRenames(delta)) &&
    delta.shapeChanged !== true
  )
}

/** A longer edit is read in the source diff; these say whether to open it. */
const SOURCE_LINES_LIMIT = 12
const SOURCE_LINE_LENGTH = 200
/** How much of a cut line stands before the first character it differs in. */
const SOURCE_LINE_LEAD = 60

function appendChangedSource(lines: DiffLine[], source: ChangedSource | null): void {
  if (source === null) return
  if (source.membersOnly) lines.push(note("only members listed on their own changed"))
  const shown = excerpt(source.lines)
  const written = (revision: ChangedLine["revision"]): string[] =>
    shown.filter((other) => other.revision === revision).map(({ text }) => text.trim())
  const others = { base: written("head"), head: written("base") }
  for (const { revision, line: at, text } of shown) {
    const cut = cutLine(text.trim(), others[revision])
    lines.push(line(revision === "base" ? "-" : "+", "source", cut, { line: at }))
  }
  const more = source.lines.length - shown.length
  if (more > 0) lines.push(note(`and ${counted(more, "more changed line", "more changed lines")}`))
}

/**
 * A long line's start, or, where a line of the other side starts alike, the part where the two
 * come to differ: cut at the start, they would read as one line twice.
 */
function cutLine(text: string, others: readonly string[]): string {
  if (text.length <= SOURCE_LINE_LENGTH) return text
  const differsAt = Math.max(
    0,
    ...others.filter((other) => other !== text).map((other) => sharedStart(text, other)),
  )
  const from =
    differsAt < SOURCE_LINE_LENGTH ? 0 : wholeCharacterAt(text, differsAt - SOURCE_LINE_LEAD)
  const to = wholeCharacterAt(text, Math.min(from + SOURCE_LINE_LENGTH, text.length))
  return `${from === 0 ? "" : "..."}${text.slice(from, to)}${to === text.length ? "" : "..."}`
}

function sharedStart(a: string, b: string): number {
  let at = 0
  while (at < a.length && a[at] === b[at]) at++
  return at
}

/** `at`, or the place before it where it falls inside a surrogate pair. */
function wholeCharacterAt(text: string, at: number): number {
  return /[\uDC00-\uDFFF]/.test(text[at] ?? "") ? at - 1 : at
}

/** The first lines, as many of each side as the other leaves room for: a long removal hides no line that came. */
function excerpt(lines: readonly ChangedLine[]): ChangedLine[] {
  const count = (revision: ChangedLine["revision"]) =>
    lines.filter((line) => line.revision === revision).length
  const half = SOURCE_LINES_LIMIT / 2
  const room = {
    base: SOURCE_LINES_LIMIT - Math.min(count("head"), half),
    head: SOURCE_LINES_LIMIT - Math.min(count("base"), half),
  }
  return lines.filter(({ revision }) => room[revision]-- > 0)
}

// A type that is its members alone has its decorators among them, each named from `@`.
function changesDecorators(shape: ShapeDelta | undefined): boolean {
  if (shape === undefined) return false
  return [...shape.removed, ...shape.modified, ...shape.added].some(({ name }) =>
    name.startsWith("@"),
  )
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

// Of a signature, the receiver, the parameter list and each overload are in the syntax string; a
// return type, a type parameter, `async`, `*` and a `@throws` tag sit outside it, and a thrown value
// in the body is a rule.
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
    if (sig.receiverChanged === true) {
      if (before?.receiver !== undefined) lines.push(line("-", "receiver", before.receiver))
      if (after?.receiver !== undefined) lines.push(line("+", "receiver", after.receiver))
    }
    appendInputs(lines, sig.inputs, before?.inputs ?? [], after?.inputs ?? [])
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

/** Written with their clauses only where nothing else tells the two orders apart. */
function localEffectOrders(
  before: readonly Effect[],
  after: readonly Effect[],
): readonly [was: string, now: string] {
  const orderOf = (effects: readonly Effect[], clauses: boolean): string =>
    effects
      .filter((effect) => effect.propagated !== true)
      .map((effect) => effectText(clauses ? effect : { ...effect, clauses: undefined }))
      .join(", ")
  const [was, now] = [orderOf(before, false), orderOf(after, false)]
  return was === now ? [orderOf(before, true), orderOf(after, true)] : [was, now]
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
    const was = elements.read(delta?.modifiedFrom?.[index])
    if (was === null) return [{ item, now: elements.line("+", item), base: null }]
    const [shownWas, shownNow] = elements.compared?.(was, item) ?? [was, item]
    const now = elements.line("+", shownNow)
    const base = { item: was, line: elements.line("-", shownWas) }
    // A base that reads like the head says nothing a reader could see, as with a line break.
    const readsAlike = renderLine({ ...base.line, sign: now.sign }) === renderLine(now)
    return [{ item, now, base: readsAlike ? null : base }]
  })
}

/**
 * The effects rows explain what the logic fingerprint reads of the effects where it differs: the
 * targets of those detected in the body, their clauses and the requests they send, in call order,
 * which the syntax string writes too, then the other propagated targets, each once. An id, a plugin, a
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
    .map(({ target, clauses, request }) =>
      JSON.stringify([target, clauses, request?.protocol, request?.method, request?.path]),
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
  /** A modified pair as its two lines show it, where they leave out what both sides hold. */
  compared?(was: T, now: T): readonly [was: T, now: T]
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
  given: readonly string[] | undefined
}

const RULES: DeltaElements<RuleLike> = {
  read: asRuleLike,
  line: ruleLine,
  compared: withGivenCompared,
}

/** The values both sides of a pair give a name are left out, so the one that changed is not lost among them. */
function withGivenCompared(was: RuleLike, now: RuleLike): readonly [RuleLike, RuleLike] {
  const before = was.given ?? []
  const after = now.given ?? []
  return [
    { ...was, given: textsBeyond(before, after) },
    { ...now, given: textsBeyond(after, before) },
  ]
}

interface EffectLike {
  id: string
  target: string
  request: EndpointParts | undefined
  clauses: readonly string[] | undefined
  line: number | undefined
  propagated: boolean | undefined
  derivedFrom: readonly string[] | undefined
  plugin: string | undefined
  confidence: Confidence | undefined
}

const EFFECTS: DeltaElements<EffectLike> = {
  read: asEffectLike,
  line: effectLine,
  compared: withClausesCompared,
}

/** Stands for the clauses both sides of a pair name, which its lines leave out. */
const SHARED_CLAUSES = "…"

function withClausesCompared(was: EffectLike, now: EffectLike): readonly [EffectLike, EffectLike] {
  const before = was.clauses ?? []
  const after = now.clauses ?? []
  const lost = textsBeyond(before, after)
  const gained = textsBeyond(after, before)
  const shared = lost.length < before.length ? [SHARED_CLAUSES] : []
  if (lost.length === 0 && gained.length === 0) {
    return [
      { ...was, clauses: undefined },
      { ...now, clauses: undefined },
    ]
  }
  return [
    { ...was, clauses: [...shared, ...lost] },
    { ...now, clauses: [...shared, ...gained] },
  ]
}

function textsBeyond(side: readonly string[], other: readonly string[]): string[] {
  const left = [...other]
  return side.filter((text) => {
    const at = left.indexOf(text)
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
}

interface CallLike {
  target: string
  line: number
  resolved: string | null
  passed: boolean
}

const CALLS: DeltaElements<CallLike> = {
  read: asCallLike,
  // What a call resolves to is all a modified one can differ in, so that is what its line says.
  line: (sign, c) => line(sign, "call", targetText(c.target), { comment: resolution(c) }),
  changedLine: (c) => line("+", "call", targetText(c.target), { comment: `now ${resolution(c)}` }),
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

export function changesCalls({ calls }: SymbolDelta): boolean {
  return (
    calls !== undefined && calls.added.length + calls.removed.length + calls.modified.length > 0
  )
}

export const NO_SOURCE: ChangedSourceOf = () => null

/** Whether an entry whose logic changed only by renames holds an edit besides them. */
export function editsBeyondRenames(
  entry: SymbolChanged | SymbolMovedChanged,
  sourceOf: ChangedSourceOf,
): boolean {
  return changesCalls(entry.delta) || (sourceOf(entry)?.lines.length ?? 0) > 0
}

/** How many targets a row that stands for an entry names of the calls lost, and of those gained. */
const CALLS_NAMED = 3

/** The calls an entry gained and lost, in the words of a row that stands for it. */
export function changedCallsText({ calls }: SymbolDelta): string {
  const named = (values: readonly unknown[]): string => {
    const targets = [...new Set(readAll(values, CALLS).map((c) => targetText(c.target)))]
    const more = targets.length - CALLS_NAMED
    return joinWithAnd([
      ...targets.slice(0, CALLS_NAMED).map(inlineCode),
      ...(more > 0 ? [`${more} more`] : []),
    ])
  }
  const says = (words: string, values: readonly unknown[] = []): string[] =>
    values.length === 0 ? [] : [`${words} ${named(values)}`]
  return [
    ...says("no longer calls", calls?.removed),
    ...says("now calls", calls?.added),
    ...says("calls another", calls?.modified),
  ].join(", ")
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
 * An added or removed input that shifts the ones after it names the one it stands before: a caller
 * that passes its arguments in order has to follow.
 */
function appendInputs(
  lines: DiffLine[],
  delta: ArrayDelta,
  before: Signature["inputs"],
  after: Signature["inputs"],
): void {
  const { kept, removed, added } = placesOf(delta, before, after)
  const written = (sign: Side, { written }: InputLike, follower: string | null): ElementLine =>
    line(sign, "param", written, { comment: follower === null ? null : `before ${follower}` })
  for (const input of readAll(delta.removed, INPUTS)) {
    const at = removed.take(input.written)
    const next = kept.find(({ was }) => at !== undefined && was > at)
    lines.push(written("-", input, shiftedName(next, before[next?.was ?? -1])))
  }
  appendModified(lines, delta, INPUTS)
  for (const input of readAll(delta.added, INPUTS)) {
    const at = added.take(input.written)
    const next = kept.find(({ now }) => at !== undefined && now > at)
    lines.push(written("+", input, shiftedName(next, after[next?.now ?? -1])))
  }
}

/** The name of an input a caller passes by position that both sides hold at another place each. */
function shiftedName(
  place: KeptPlace | undefined,
  input: Signature["inputs"][number] | undefined,
): string | null {
  if (place === undefined || input === undefined || place.was === place.now) return null
  return input.keywordOnly === true ? null : input.name
}

interface KeptPlace {
  readonly was: number
  readonly now: number
}

/** Values by a text several may share, each text's taken in the order they were put. */
class ByText {
  readonly #values = new Map<string, number[]>()

  put(text: string, value: number): void {
    const values = this.#values.get(text)
    if (values === undefined) this.#values.set(text, [value])
    else values.push(value)
  }

  take(text: string): number | undefined {
    return this.#values.get(text)?.shift()
  }
}

/**
 * Where each input `delta` says one side alone holds stands on that side, and where the ones both
 * hold stand on each, found by walking the two lists together as the diff paired them.
 */
function placesOf(
  delta: ArrayDelta,
  before: Signature["inputs"],
  after: Signature["inputs"],
): { readonly kept: readonly KeptPlace[]; readonly removed: ByText; readonly added: ByText } {
  const listed = (values: readonly unknown[]): ByText => {
    const texts = new ByText()
    for (const [index, input] of readAll(values, INPUTS).entries()) texts.put(input.written, index)
    return texts
  }
  const edited = new ByText()
  const editOf = (was: string, now: string): string => JSON.stringify([was, now])
  for (const { item, base } of modifiedLines(delta, INPUTS)) {
    if (base !== null) edited.put(editOf(base.item.written, item.written), 0)
  }
  const gone = listed(delta.removed)
  const come = listed(delta.added)
  const kept: KeptPlace[] = []
  const removed = new ByText()
  const added = new ByText()
  let was = 0
  let now = 0
  while (was < before.length || now < after.length) {
    const from = before[was]
    const to = after[now]
    const fromText = from === undefined ? null : formatInput(from)
    const toText = to === undefined ? null : formatInput(to)
    const both = fromText !== null && toText !== null
    if (both && (fromText === toText || edited.take(editOf(fromText, toText)) !== undefined)) {
      kept.push({ was: was++, now: now++ })
    } else if (fromText !== null && gone.take(fromText) !== undefined) {
      removed.put(fromText, was++)
    } else if (toText !== null && come.take(toText) !== undefined) {
      added.put(toText, now++)
    } else {
      // A `diff.json` that did not record which old input became which new one.
      if (both) kept.push({ was, now })
      was++
      now++
    }
  }
  return { kept, removed, added }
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
    given: stringsOf(value.given),
  }
}

function asEffectLike(value: unknown): EffectLike | null {
  if (!isRecord(value)) return null
  const { id, target, request, clauses, line, propagated, derivedFrom, plugin, confidence } = value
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
    clauses: stringsOf(clauses),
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
  const { target, line, resolved, passed } = value
  if (typeof target !== "string" || typeof line !== "number") return null
  return {
    target,
    line,
    resolved: typeof resolved === "string" ? resolved : null,
    passed: passed === true,
  }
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
