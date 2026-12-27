import {
  canonicalLocalEffect,
  canonicalLogicRule,
  compareCodeUnit,
  compareShapeMembers,
  exportNames,
  groupBy,
  stringArraysEqual,
  symbolIdParts,
} from "@aburi/core"
import type {
  ArrayDelta,
  Call,
  Decorator,
  Effect,
  EndpointRequest,
  Symbol as IRSymbol,
  MiddlewareDelta,
  Rule,
  RuleMove,
  ShapeDelta,
  ShapeMember,
  ShapeMemberChange,
  Signature,
  SignatureDelta,
  SymbolDelta,
  SymbolId,
} from "@aburi/types"
import { DiffError } from "./errors"
import {
  appearInAnotherOrder,
  beyondCounts,
  longestCommonSubsequence,
  pairInOrder,
  type Slot,
  slotsOf,
} from "./sequence"
import { componentChanged, confidenceChanged, routesChanged, shapeChanged } from "./status"

export const DEFAULT_LINE_FUZZ = 2
export const MAX_LINE_FUZZ = 10
export const MIN_LINE_FUZZ = 0

export interface DeltaOptions {
  /**
   * How many lines apart, each counted from its own Symbol's first line, an edited rule, call or
   * decorator may sit from its predecessor and still pair with it: an integer from
   * `MIN_LINE_FUZZ` to `MAX_LINE_FUZZ`, `DEFAULT_LINE_FUZZ` when left out.
   */
  lineFuzz?: number
}

/** The head id of each base Symbol the diff paired; a base id it does not hold stands for itself. */
export type HeadIds = ReadonlyMap<SymbolId, SymbolId>

const NO_HEAD_IDS: HeadIds = new Map()

/** What the head writes for the target of a base call, where the diff knows of a rename. */
export type TargetInHead = (target: string) => string

type HeadIdOf = (id: SymbolId) => SymbolId

/**
 * With `headIds`, a callee the diff paired under another id is the same callee, so a call to it and
 * an effect propagated from it are not modified for that alone. With `targetInHead`, neither is a
 * call through a name that was renamed.
 */
export function computeSymbolDelta(
  base: IRSymbol,
  head: IRSymbol,
  options: DeltaOptions = {},
  headIds: HeadIds = NO_HEAD_IDS,
  targetInHead: TargetInHead = (target) => target,
): SymbolDelta {
  const fuzz = lineFuzzOf(options)
  const headIdOf: HeadIdOf = (id) => headIds.get(id) ?? id
  const origins: Origins = [base.source.startLine, head.source.startLine]
  const middleware =
    base.middleware === undefined && head.middleware === undefined
      ? {}
      : { middleware: diffMiddleware(base.middleware ?? [], head.middleware ?? []) }
  const shape =
    base.shape === undefined && head.shape === undefined
      ? {}
      : { shape: diffShape(base.shape ?? [], head.shape ?? []) }
  return {
    apiChanged: base.fingerprint.api !== head.fingerprint.api,
    logicChanged: base.fingerprint.logic !== head.fingerprint.logic,
    syntaxChanged: base.fingerprint.syntax !== head.fingerprint.syntax,
    componentChanged: componentChanged(base, head),
    visibilityChanged: base.visibility !== head.visibility,
    confidenceChanged: confidenceChanged(base, head),
    shapeChanged: shapeChanged(base, head),
    routesChanged: routesChanged(base, head),
    ...diffRules(base.rules, head.rules, origins, fuzz),
    effects: diffEffects(base.effects, head.effects, origins, headIdOf),
    effectsReordered: appearInAnotherOrder(localEffects(base.effects), localEffects(head.effects)),
    calls: diffCalls(base.calls, head.calls, origins, fuzz, { headIdOf, targetInHead }),
    decorators: diffDecorators(base.decorators, head.decorators, origins, fuzz),
    exportedAs: diffStringSet(exportNames(base), exportNames(head)),
    signature: diffSignature(base.signature ?? null, head.signature ?? null),
    ...middleware,
    ...shape,
  }
}

/** The window `options` ask for, refused where it is no window. */
export function lineFuzzOf({ lineFuzz: value = DEFAULT_LINE_FUZZ }: DeltaOptions): number {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new DiffError(
      `lineFuzz must be an integer in [${MIN_LINE_FUZZ}, ${MAX_LINE_FUZZ}]; got ${String(value)}.`,
      { code: "invalid-line-fuzz", value: String(value) },
    )
  }
  if (value < MIN_LINE_FUZZ || value > MAX_LINE_FUZZ) {
    throw new DiffError(
      `lineFuzz must be within [${MIN_LINE_FUZZ}, ${MAX_LINE_FUZZ}]; got ${value}.`,
      { code: "invalid-line-fuzz", value: String(value) },
    )
  }
  return value
}

interface Identified<T> {
  item: T
  key: string
  /** What names the element where its key does not: two that share it may be one under two keys. */
  alias?: string | undefined
  line: number
}

/**
 * The first line of the base and of the head Symbol. An element's line is counted from its own
 * Symbol's, so an edit in a body that lines were inserted above still sits beside its predecessor.
 */
type Origins = readonly [base: number, head: number]

function identifyEach<T>(
  base: readonly T[],
  head: readonly T[],
  origins: Origins,
  identify: (element: T, origin: number, side: "base" | "head") => Identified<T>,
): [Identified<T>[], Identified<T>[]] {
  return [
    base.map((element) => identify(element, origins[0], "base")),
    head.map((element) => identify(element, origins[1], "head")),
  ]
}

function classifyArrayDelta<T>(
  base: readonly Identified<T>[],
  head: readonly Identified<T>[],
  isEqual: (a: T, b: T) => boolean,
  lineFuzz: number,
): ArrayDelta {
  return arrayDeltaOf(
    itemsOf(base),
    itemsOf(head),
    pairElements(base, head, isEqual, lineFuzz),
    isEqual,
  )
}

function itemsOf<T>(elements: readonly Identified<T>[]): T[] {
  return elements.map(({ item }) => item)
}

/** The position of the base element each paired head element is, by the head element's own. */
type Pairing = ReadonlyMap<number, number>

function pairElements<T>(
  base: readonly Identified<T>[],
  head: readonly Identified<T>[],
  isEqual: (a: T, b: T) => boolean,
  lineFuzz: number,
): Pairing {
  const freeBase = new Set(base.map((_, index) => index))
  const freeHead = new Set(head.map((_, index) => index))
  const pairing = new Map<number, number>()
  const isExact = (b: Identified<T>, h: Identified<T>): boolean => isEqual(b.item, h.item)
  const isNear = (b: Identified<T>, h: Identified<T>): boolean =>
    Math.abs(b.line - h.line) <= lineFuzz
  const byKey = groupsBy(base, head, ({ key }) => key)
  const byAlias = groupsBy(base, head, ({ alias }) => alias)
  for (const [groups, admits] of [
    [byKey, isExact],
    [byAlias, isExact],
    [byKey, isNear],
  ] as const) {
    for (const group of groups) {
      const pairs = pairInOrder(
        group.base.filter(({ index }) => freeBase.has(index)),
        group.head.filter(({ index }) => freeHead.has(index)),
        (b, h) => (admits(b.element, h.element) ? Math.abs(b.element.line - h.element.line) : null),
      )
      for (const [b, h] of pairs) {
        freeBase.delete(b.index)
        freeHead.delete(h.index)
        pairing.set(h.index, b.index)
      }
    }
  }
  return pairing
}

function arrayDeltaOf<T>(
  base: readonly T[],
  head: readonly T[],
  pairing: Pairing,
  isEqual: (a: T, b: T) => boolean,
): ArrayDelta {
  const added: T[] = []
  const modified: T[] = []
  const modifiedFrom: T[] = []
  for (const [index, item] of head.entries()) {
    const partner = pairing.get(index)
    const counterpart = partner === undefined ? undefined : base[partner]
    if (counterpart === undefined) added.push(item)
    else if (!isEqual(counterpart, item)) {
      modified.push(item)
      modifiedFrom.push(counterpart)
    }
  }
  const paired = new Set(pairing.values())
  const removed = base.filter((_, index) => !paired.has(index))
  return { added, removed, modified, ...(modified.length === 0 ? {} : { modifiedFrom }) }
}

interface Group<T> {
  readonly base: Slot<Identified<T>>[]
  readonly head: Slot<Identified<T>>[]
}

/** The elements of the two sides that share what `name` gives; one it gives nothing is in none. */
function groupsBy<T>(
  base: readonly Identified<T>[],
  head: readonly Identified<T>[],
  name: (element: Identified<T>) => string | undefined,
): Group<T>[] {
  const headByName = groupBy(slotsOf(head), ({ element }) => name(element))
  return [...groupBy(slotsOf(base), ({ element }) => name(element))].flatMap(([shared, slots]) => {
    const counterparts = shared === undefined ? undefined : headByName.get(shared)
    return counterparts === undefined ? [] : [{ base: slots, head: counterparts }]
  })
}

function diffRules(
  base: readonly Rule[],
  head: readonly Rule[],
  origins: Origins,
  lineFuzz: number,
): Required<Pick<SymbolDelta, "rules" | "rulesMoved">> {
  const [b, h] = identifyEach(base, head, origins, (rule, origin) => ({
    item: rule,
    key: rule.type,
    line: rule.line - origin,
  }))
  const pairing = pairElements(b, h, rulesEqual, lineFuzz)
  return {
    rules: arrayDeltaOf(base, head, pairing, rulesEqual),
    rulesMoved: movedRules(base, head, pairing),
  }
}

/**
 * The fewest rules whose move accounts for the order `logic` reads having changed. A rule that
 * passed another of its type may be left unpaired, and is then in `removed` and `added` already.
 */
function movedRules(base: readonly Rule[], head: readonly Rule[], pairing: Pairing): RuleMove[] {
  if (!appearInAnotherOrder(base.map(asLogicReads), head.map(asLogicReads))) return []
  const paired = new Set(pairing.values())
  const was = base.filter((_, index) => paired.has(index))
  const now = head.filter((_, index) => pairing.has(index))
  const inPlace = longestCommonSubsequence(was.map(asLogicReads), now.map(asLogicReads))
  const stayedInBase = new Set(inPlace.map(([index]) => index))
  const stayedInHead = new Set(inPlace.map(([, index]) => index))
  const left = groupBy(
    was.filter((_, index) => !stayedInBase.has(index)),
    asLogicReads,
  )
  return now
    .filter((_, index) => !stayedInHead.has(index))
    .flatMap((after) => {
      const before = left.get(asLogicReads(after))?.shift()
      return before === undefined ? [] : [{ before, after }]
    })
}

function asLogicReads(rule: Rule): string {
  return JSON.stringify(canonicalLogicRule(rule))
}

function rulesEqual(a: Rule, b: Rule): boolean {
  return (
    a.type === b.type &&
    (a.condition ?? null) === (b.condition ?? null) &&
    (a.what ?? null) === (b.what ?? null) &&
    (a.expr ?? null) === (b.expr ?? null) &&
    (a.loopKind ?? null) === (b.loopKind ?? null) &&
    stringArraysEqual(a.given ?? [], b.given ?? [])
  )
}

function diffEffects(
  base: readonly Effect[],
  head: readonly Effect[],
  origins: Origins,
  headIdOf: HeadIdOf,
): ArrayDelta {
  const [b, h] = identifyEach(base, head, origins, (effect, origin) => ({
    item: effect,
    key: `${effect.id}::${effect.target}`,
    line: effect.line === undefined ? 0 : effect.line - origin,
  }))
  const isEqual = (was: Effect, now: Effect): boolean => effectsEqual(was, now, headIdOf)
  return classifyArrayDelta(b, h, isEqual, Number.POSITIVE_INFINITY)
}

// The sequence `logic` hashes, so the flag moves exactly when that order does.
function localEffects(effects: readonly Effect[]): string[] {
  return effects
    .filter((effect) => effect.propagated !== true)
    .map((effect) => JSON.stringify(canonicalLocalEffect(effect)))
}

function effectsEqual(base: Effect, head: Effect, headIdOf: HeadIdOf): boolean {
  return (
    base.id === head.id &&
    base.target === head.target &&
    base.plugin === head.plugin &&
    base.confidence === head.confidence &&
    (base.propagated ?? false) === (head.propagated ?? false) &&
    stringArraysEqual(
      sortedStrings(base.derivedFrom?.map(headIdOf)),
      sortedStrings(head.derivedFrom),
    ) &&
    stringArraysEqual(base.clauses ?? [], head.clauses ?? []) &&
    requestsEqual(base.request, head.request)
  )
}

// `servedBy` follows the routes other Symbols declare, which their own entries report.
function requestsEqual(a: EndpointRequest | undefined, b: EndpointRequest | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.protocol === b.protocol && a.method === b.method && a.path === b.path
}

function sortedStrings(list: readonly string[] | undefined): string[] {
  return [...(list ?? [])].sort(compareCodeUnit)
}

interface NamesInHead {
  readonly headIdOf: HeadIdOf
  readonly targetInHead: TargetInHead
}

function diffCalls(
  base: readonly Call[],
  head: readonly Call[],
  origins: Origins,
  lineFuzz: number,
  { headIdOf, targetInHead }: NamesInHead,
): ArrayDelta {
  const [b, h] = identifyEach(base, head, origins, (call, origin, side) => ({
    item: call,
    key: side === "base" ? targetInHead(call.target) : call.target,
    alias: calleeOf(call, side === "base" ? headIdOf : asItIs),
    line: call.line - origin,
  }))
  const isEqual = (was: Call, now: Call): boolean =>
    callsEqual(was, now, { headIdOf, targetInHead })
  return classifyArrayDelta(b, h, isEqual, lineFuzz)
}

const asItIs: HeadIdOf = (id) => id

function calleeOf(call: Call, headIdOf: HeadIdOf): SymbolId | undefined {
  return call.resolved === null ? undefined : headIdOf(call.resolved)
}

/** A call to a function that took another name, or through one, is written with it, and is the same call. */
function callsEqual(base: Call, head: Call, { headIdOf, targetInHead }: NamesInHead): boolean {
  return (
    calleeOf(base, headIdOf) === calleeOf(head, asItIs) &&
    (targetInHead(base.target) === head.target || qualifiedNameOf(base) !== qualifiedNameOf(head))
  )
}

function qualifiedNameOf({ resolved }: Call): string | undefined {
  return resolved === null ? undefined : symbolIdParts(resolved)?.qualifiedName
}

function diffDecorators(
  base: readonly Decorator[],
  head: readonly Decorator[],
  origins: Origins,
  lineFuzz: number,
): ArrayDelta {
  const [b, h] = identifyEach(base, head, origins, (decorator, origin) => ({
    item: decorator,
    key: decorator.name,
    line: decorator.line - origin,
  }))
  return classifyArrayDelta(b, h, decoratorsEqual, lineFuzz)
}

function decoratorsEqual(a: Decorator, b: Decorator): boolean {
  return (
    a.name === b.name &&
    (a.qualifier ?? null) === (b.qualifier ?? null) &&
    stringArraysEqual(a.arguments, b.arguments)
  )
}

type SignatureInput = Signature["inputs"][number]

// Told apart by what an input is, which its bindings only repeat.
function inputKey(input: SignatureInput): string {
  return JSON.stringify([
    input.name,
    input.type,
    input.optional === true,
    input.rest === true,
    input.modifiers ?? [],
    sortedStrings(input.decorators),
  ])
}

function diffSignature(base: Signature | null, head: Signature | null): SignatureDelta | null {
  if (base === null) return head === null ? null : oneSidedSignatureDelta(head, "added")
  if (head === null) return oneSidedSignatureDelta(base, "removed")
  return {
    inputs: diffInputs(base.inputs, head.inputs),
    outputs: diffStringList(base.outputs, head.outputs),
    throws: diffStringSet(base.throws, head.throws),
    asyncChanged: base.async !== head.async,
    generatorChanged: base.generator !== head.generator,
    ...receiverDelta(base, head),
    typeParametersChanged: !stringArraysEqual(base.typeParameters, head.typeParameters),
    ...overloadsDelta(base.overloads ?? [], head.overloads ?? []),
  }
}

function receiverDelta(a: Signature, b: Signature | null): Pick<SignatureDelta, "receiverChanged"> {
  if (a.receiver === undefined && b?.receiver === undefined) return {}
  return { receiverChanged: a.receiver !== b?.receiver }
}

/**
 * Paired by name in one order across the whole list, so an input put in front of the others is the
 * one added, and two that changed places are not both where they were.
 */
function diffInputs(base: readonly SignatureInput[], head: readonly SignatureInput[]): ArrayDelta {
  const alike = (a: SignatureInput, b: SignatureInput): boolean => inputKey(a) === inputKey(b)
  const pairs = pairInOrder(slotsOf(base), slotsOf(head), ({ element: was }, { element: now }) => {
    if (was.name !== now.name) return null
    return alike(was, now) ? 0 : 1
  })
  return arrayDeltaOf(base, head, new Map(pairs.map(([was, now]) => [now.index, was.index])), alike)
}

function overloadsDelta(
  base: readonly Signature[],
  head: readonly Signature[],
): Pick<SignatureDelta, "overloads"> {
  if (base.length === 0 && head.length === 0) return {}
  return {
    overloads: {
      added: beyondCounts(head, base, overloadKey),
      removed: beyondCounts(base, head, overloadKey),
      reordered: appearInAnotherOrder(base.map(overloadKey), head.map(overloadKey)),
    },
  }
}

function overloadKey(overload: Signature): string {
  return JSON.stringify([
    overload.inputs.map(inputKey),
    overload.outputs,
    sortedStrings(overload.throws),
    overload.async,
    overload.generator,
    overload.receiver ?? null,
    overload.typeParameters,
  ])
}

function oneSidedSignatureDelta(present: Signature, bucket: "added" | "removed"): SignatureDelta {
  const whole = (values: readonly unknown[]): ArrayDelta => ({
    added: bucket === "added" ? [...values] : [],
    removed: bucket === "removed" ? [...values] : [],
    modified: [],
  })
  return {
    inputs: whole(present.inputs),
    outputs: whole(present.outputs),
    throws: whole(present.throws),
    asyncChanged: present.async,
    generatorChanged: present.generator,
    ...receiverDelta(present, null),
    typeParametersChanged: present.typeParameters.length > 0,
    ...(bucket === "added"
      ? overloadsDelta([], present.overloads ?? [])
      : overloadsDelta(present.overloads ?? [], [])),
  }
}

function diffMiddleware(base: readonly string[], head: readonly string[]): MiddlewareDelta {
  return {
    added: beyondCounts(head, base),
    removed: beyondCounts(base, head),
    reordered: appearInAnotherOrder(base, head),
  }
}

function diffShape(base: readonly ShapeMember[], head: readonly ShapeMember[]): ShapeDelta {
  const leftInBase = beyondCounts(base, head, memberKey)
  const leftInHead = beyondCounts(head, base, memberKey)
  const headOfName = new Map<string, ShapeMember[]>()
  for (const member of leftInHead) {
    const sameName = headOfName.get(member.name) ?? []
    sameName.push(member)
    headOfName.set(member.name, sameName)
  }
  const removed: ShapeMember[] = []
  const modified: ShapeMemberChange[] = []
  const paired = new Set<ShapeMember>()
  for (const member of leftInBase) {
    const counterpart = headOfName.get(member.name)?.shift()
    if (counterpart === undefined) {
      removed.push(member)
      continue
    }
    paired.add(counterpart)
    modified.push({ name: member.name, before: member.text, after: counterpart.text })
  }
  return {
    added: leftInHead.filter((member) => !paired.has(member)).sort(compareShapeMembers),
    removed: removed.sort(compareShapeMembers),
    modified: modified.sort(
      (a, b) => compareCodeUnit(a.name, b.name) || compareCodeUnit(a.before, b.before),
    ),
  }
}

function memberKey(member: ShapeMember): string {
  return JSON.stringify([member.name, member.text])
}

function diffStringList(base: readonly string[], head: readonly string[]): ArrayDelta {
  const added: string[] = []
  const removed: string[] = []
  const max = Math.max(base.length, head.length)
  for (let i = 0; i < max; i++) {
    const b = i < base.length ? base[i] : undefined
    const h = i < head.length ? head[i] : undefined
    if (b === undefined && h !== undefined) added.push(h)
    else if (h === undefined && b !== undefined) removed.push(b)
    else if (b !== h) {
      if (b !== undefined) removed.push(b)
      if (h !== undefined) added.push(h)
    }
  }
  return { added, removed, modified: [] }
}

function diffStringSet(base: readonly string[], head: readonly string[]): ArrayDelta {
  const setB = new Set(base)
  const setH = new Set(head)
  const added: string[] = []
  const removed: string[] = []
  for (const h of setH) if (!setB.has(h)) added.push(h)
  for (const b of setB) if (!setH.has(b)) removed.push(b)
  return { added, removed, modified: [] }
}
