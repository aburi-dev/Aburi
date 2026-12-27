import {
  canonicalLogicRule,
  compareCodeUnit,
  hashCanonicalObject,
  type LogicRule,
  logicFingerprint,
  type MemberSeparator,
  memberSeparator,
  normalizeFingerprintString,
  RULE_TEXT_LIMIT,
} from "@aburi/core"
import type { Call, Symbol as IRSymbol, LogicRename, Rule, SymbolDelta } from "@aburi/types"
import { appendTo } from "../collections"
import type { SymbolPair } from "../match"
import { sameType } from "../signature"
import { ownerPart } from "../similarity"
import { isIdentifierName, type ReadingKind, substitute, type Token, tokenize } from "./readings"

export interface RenameReader {
  /** The renames that alone account for a pair's logic change, empty where none does. */
  logicRenames(pair: SymbolPair): LogicRename[]
  /** What `pair`'s head writes for the target of a base call, which a rename alone may respell. */
  targetRenamer(pair: SymbolPair): (target: string) => string
}

type RenamedReading = Exclude<ReadingKind, "shorthand">

interface Rename {
  readonly reading: RenamedReading
  readonly from: string
  readonly to: string
  readonly record: LogicRename
}

/** The members of one class that share a `this`: its instance members, or its static ones. */
interface Scope {
  readonly owner: IRSymbol
  readonly ownerName: string
  readonly separator: MemberSeparator
  readonly key: string
}

interface ScopePair {
  readonly base: Scope
  readonly head: Scope
}

interface Side {
  scopeOf(symbol: IRSymbol): Scope | null
  members(scope: Scope): readonly IRSymbol[]
}

interface TopLevelRename {
  readonly base: IRSymbol
  readonly head: IRSymbol
  readonly rename: Rename
}

// The rule texts a rename may reach, `given` beside them. Every other field the logic fingerprint
// hashes is compared as it is, so a field it starts to hash is never taken for a rename's.
const RULE_TEXT_FIELDS = [
  "condition",
  "what",
  "expr",
] as const satisfies readonly (keyof LogicRule)[]
type RuleTextField = (typeof RULE_TEXT_FIELDS)[number]
const ELLIPSIS = "..."
const CUT_LENGTH = RULE_TEXT_LIMIT + ELLIPSIS.length
const STATIC: MemberSeparator = memberSeparator("static")
const INSTANCE: MemberSeparator = memberSeparator("instance")

function memberRename(
  kind: "symbol" | "field",
  scopes: ScopePair,
  from: string,
  to: string,
): Rename {
  return {
    reading: "member-of-this",
    from,
    to,
    record: { kind, from: memberOf(scopes.base, from), to: memberOf(scopes.head, to) },
  }
}

function topLevelRename(from: string, to: string): Rename {
  return { reading: "name", from, to, record: { kind: "symbol", from, to } }
}

function parameterRename(from: string, to: string): Rename {
  return { reading: "name", from, to, record: { kind: "parameter", from, to } }
}

export function renameReader(
  baseSymbols: readonly IRSymbol[],
  headSymbols: readonly IRSymbol[],
  pairs: readonly SymbolPair[],
): RenameReader {
  const base = sideOf(baseSymbols)
  const head = sideOf(headSymbols)
  const scopesOf = scopeMatcher(base, head, pairs)
  const symbols = renamedSymbols(pairs, scopesOf)
  const tokens = memoize(tokenize)
  const fieldRenames = new Map<string, readonly Rename[]>()
  const fieldRenamesBetween = (scopes: ScopePair): readonly Rename[] => {
    const key = scopePairKey(scopes)
    const known = fieldRenames.get(key)
    if (known !== undefined) return known
    const found = renamedFields(scopes, base, head, symbols.pairsIn(scopes), tokens)
    fieldRenames.set(key, found)
    return found
  }

  const renamesAt = (pair: SymbolPair): Rename[] => {
    const scopes = scopesOf(pair)
    return unambiguous([
      ...parameterRenames(pair.base, pair.head),
      ...(scopes === null ? [] : [...symbols.membersOf(scopes), ...fieldRenamesBetween(scopes)]),
      ...symbols.topLevelFor(pair),
    ])
  }

  const logicRenames = (pair: SymbolPair): LogicRename[] => {
    if (pair.base.fingerprint.logic === pair.head.fingerprint.logic) return []
    const candidates = renamesAt(pair)
    if (candidates.length === 0) return []
    const read = readingsIn(logicTexts(pair.base), tokens)
    const used = candidates.filter((rename) => read.get(rename.reading)?.has(rename.from) === true)
    if (used.length === 0) return []
    const collides = used.some(
      (rename) =>
        read.get(rename.reading)?.has(rename.to) === true ||
        (rename.reading === "name" &&
          (read.get("shorthand")?.has(rename.from) === true ||
            read.get("shorthand")?.has(rename.to) === true)),
    )
    if (collides) return []
    const rewrite = rewriter(used, tokens)
    return readsAlike(pair.base, pair.head, rewrite) ? sortedRecords(used) : []
  }

  const targetRenamer = (pair: SymbolPair): ((target: string) => string) => {
    if (pair.base.calls.length === 0) return (target) => target
    const candidates = renamesAt(pair)
    if (candidates.length === 0) return (target) => target
    const read = readingsIn(
      pair.base.calls.map((call) => call.target),
      tokens,
    )
    // Two names the base calls through would be told apart no more once one is written as the other.
    return rewriter(
      candidates.filter((rename) => read.get(rename.reading)?.has(rename.to) !== true),
      tokens,
    )
  }

  return { logicRenames, targetRenamer }
}

/** Writes the base's code of a pair with the names its delta and its parameters say were renamed. */
export function nameRewriter({
  before,
  after,
  delta,
}: {
  readonly before: IRSymbol
  readonly after: IRSymbol
  readonly delta: Pick<SymbolDelta, "logicRenames">
}): (code: string) => string {
  const renames = unambiguous([
    ...parameterRenames(before, after),
    ...(delta.logicRenames ?? []).map((record): Rename => {
      const from = lastSegment(record.from)
      return {
        reading: from === record.from ? "name" : "member-of-this",
        from,
        to: lastSegment(record.to),
        record,
      }
    }),
  ])
  return renames.length === 0 ? (code) => code : rewriter(renames, tokenize)
}

function scopeMatcher(
  base: Side,
  head: Side,
  pairs: readonly SymbolPair[],
): (pair: SymbolPair) => ScopePair | null {
  const classPartners = new Map<string, string>()
  for (const pair of pairs) {
    if (pair.base.kind === "class" && pair.head.kind === "class") {
      classPartners.set(pair.base.id, pair.head.id)
    }
  }
  return (pair) => {
    const from = base.scopeOf(pair.base)
    const to = head.scopeOf(pair.head)
    if (from === null || to === null) return null
    const correspond =
      classPartners.get(from.owner.id) === to.owner.id && from.separator === to.separator
    return correspond ? { base: from, head: to } : null
  }
}

interface RenamedSymbols {
  /** The class members paired under another name, read off `this` in `scopes`. */
  membersOf(scopes: ScopePair): readonly Rename[]
  /** The top-level Symbols paired under another name that `pair` calls by it on both sides. */
  topLevelFor(pair: SymbolPair): Rename[]
  pairsIn(scopes: ScopePair): readonly SymbolPair[]
}

function renamedSymbols(
  pairs: readonly SymbolPair[],
  scopesOf: (pair: SymbolPair) => ScopePair | null,
): RenamedSymbols {
  const members = new Map<string, Rename[]>()
  const pairsInScopes = new Map<string, SymbolPair[]>()
  const topLevel = new Map<string, TopLevelRename>()
  for (const pair of pairs) {
    const scopes = scopesOf(pair)
    if (scopes !== null) appendTo(pairsInScopes, scopePairKey(scopes), pair)
    const from = qualifiedNameOf(pair.base)
    const to = qualifiedNameOf(pair.head)
    const fromName = lastSegment(from)
    const toName = lastSegment(to)
    if (fromName === toName || !isIdentifierName(fromName) || !isIdentifierName(toName)) continue
    if (ownerPart(from) === "" && ownerPart(to) === "") {
      const rename = topLevelRename(fromName, toName)
      topLevel.set(pair.base.id, { base: pair.base, head: pair.head, rename })
    } else if (scopes !== null) {
      appendTo(members, scopePairKey(scopes), memberRename("symbol", scopes, fromName, toName))
    }
  }
  return {
    membersOf: (scopes) => members.get(scopePairKey(scopes)) ?? [],
    pairsIn: (scopes) => pairsInScopes.get(scopePairKey(scopes)) ?? [],
    topLevelFor(pair) {
      if (topLevel.size === 0) return []
      const called = new Set<TopLevelRename>()
      for (const call of pair.base.calls) {
        const rename =
          call.resolved === null ? undefined : topLevel.get(topLevelIdOf(call.resolved))
        if (rename !== undefined) called.add(rename)
      }
      // A bare name is the top-level Symbol's only where nothing nearer binds it: a parameter, or a
      // local, whose calls resolve elsewhere.
      const parameters = new Set([...inputNamesOf(pair.base), ...inputNamesOf(pair.head)])
      return [...called]
        .filter(
          ({ base, head, rename }) =>
            !parameters.has(rename.from) &&
            !parameters.has(rename.to) &&
            everyCallReaches(pair.base.calls, rename.from, base.id) &&
            everyCallReaches(pair.head.calls, rename.to, head.id),
        )
        .map(({ rename }) => rename)
    },
  }
}

/** Some call names `name` first, and each that does runs the Symbol `id` or one of its members. */
function everyCallReaches(calls: readonly Call[], name: string, id: string): boolean {
  const naming = calls.filter((call) => leadingName(call.target) === name)
  return (
    naming.length > 0 &&
    naming.every(({ resolved }) => resolved !== null && topLevelIdOf(resolved) === id)
  )
}

function inputNamesOf(symbol: IRSymbol): string[] {
  return (symbol.signature?.inputs ?? []).flatMap((input) => [
    input.name,
    ...(input.bindings ?? []),
  ])
}

function sideOf(symbols: readonly IRSymbol[]): Side {
  const byId = new Map(symbols.map((symbol) => [symbol.id, symbol]))
  const scopes = new Map<string, Scope | null>()
  let grouped: Map<string, IRSymbol[]> | null = null
  const scopeOf = (symbol: IRSymbol): Scope | null => {
    const known = scopes.get(symbol.id)
    if (known !== undefined) return known
    const found = enclosingClass(symbol, byId)
    scopes.set(symbol.id, found)
    return found
  }
  return {
    scopeOf,
    members(scope) {
      if (grouped === null) {
        grouped = new Map()
        for (const symbol of symbols) {
          const of = scopeOf(symbol)
          if (of !== null) appendTo(grouped, of.key, symbol)
        }
      }
      return grouped.get(scope.key) ?? []
    },
  }
}

function enclosingClass(symbol: IRSymbol, byId: ReadonlyMap<string, IRSymbol>): Scope | null {
  const hash = symbol.id.indexOf("#") + 1
  const qualifiedName = symbol.id.slice(hash)
  const ownerName = ownerPart(qualifiedName)
  if (ownerName === "") return null
  const owner = byId.get(`${symbol.id.slice(0, hash)}${ownerName}`)
  if (owner?.kind !== "class") return null
  const separator = qualifiedName.startsWith(STATIC, ownerName.length) ? STATIC : INSTANCE
  return { owner, ownerName, separator, key: `${owner.id}${separator}` }
}

/**
 * A data field is no Symbol, so nothing pairs it: its rename is read off the class's declarations,
 * the old name's in the base alone and the new one's in the head alone, alike but for the name, and
 * off its members, which line the two names up with each other and with no other name.
 */
function renamedFields(
  scopes: ScopePair,
  base: Side,
  head: Side,
  pairs: readonly SymbolPair[],
  tokens: (text: string) => readonly Token[],
): Rename[] {
  const baseFields = declaredIn(scopes.base)
  const headFields = declaredIn(scopes.head)
  if (baseFields.size === 0 || headFields.size === 0) return []
  const baseMembers = base.members(scopes.base)
  const headMembers = head.members(scopes.head)
  const memberNames = new Set([...baseMembers, ...headMembers].map((symbol) => memberName(symbol)))
  const baseReads = membersReadOfThis([scopes.base.owner, ...baseMembers], tokens)
  const headReads = membersReadOfThis([scopes.head.owner, ...headMembers], tokens)
  const gone = (name: string): boolean =>
    baseFields.has(name) && !headFields.has(name) && !headReads.has(name) && !memberNames.has(name)
  const fresh = (name: string): boolean =>
    headFields.has(name) && !baseFields.has(name) && !baseReads.has(name) && !memberNames.has(name)

  const forward = new Map<string, Set<string>>()
  const backward = new Map<string, Set<string>>()
  for (const pair of pairs) {
    for (const { from, to, cut } of alignedTexts(pair.base, pair.head)) {
      for (const [was, is] of renamesLinedUp(tokens(from), tokens(to), cut)) {
        addTo(forward, was, is)
        addTo(backward, is, was)
      }
    }
  }
  const renames: Rename[] = []
  for (const [from, targets] of forward) {
    const [to] = targets
    if (targets.size !== 1 || to === undefined || backward.get(to)?.size !== 1) continue
    if (!gone(from) || !fresh(to)) continue
    const was = baseFields.get(from)
    const is = headFields.get(to)
    if (was === undefined || is === undefined) continue
    if (!declaredAlike(tokens(was), tokens(is), from, to)) continue
    renames.push(memberRename("field", scopes, from, to))
  }
  return renames
}

/** The data members the scope's class declares for it, by name, each its declaration's text. */
function declaredIn(scope: Scope): ReadonlyMap<string, string> {
  const isStatic = scope.separator === STATIC
  return new Map(
    (scope.owner.fields ?? [])
      .filter((field) => (field.static === true) === isStatic)
      .map((field) => [field.name, field.text]),
  )
}

/** The two declarations differ in the name alone, wherever they write it. */
function declaredAlike(
  was: readonly Token[],
  is: readonly Token[],
  from: string,
  to: string,
): boolean {
  if (was.length !== is.length) return false
  let renamed = false
  for (const [index, token] of was.entries()) {
    const other = is[index]
    if (other === undefined) return false
    if (token.text === other.text) continue
    if (token.text !== from || other.text !== to) return false
    renamed = true
  }
  return renamed
}

function membersReadOfThis(
  symbols: readonly IRSymbol[],
  tokens: (text: string) => readonly Token[],
): Set<string> {
  const names = new Set<string>()
  for (const symbol of symbols) {
    for (const text of textsOf(symbol)) {
      for (const token of tokens(text)) {
        if (token.reading === "member-of-this") names.add(token.text)
      }
    }
  }
  return names
}

interface AlignedText {
  readonly from: string
  readonly to: string
  /** Either side was cut at the limit, so the two line up only as far as the shorter shows. */
  readonly cut: boolean
}

function alignedTexts(base: IRSymbol, head: IRSymbol): AlignedText[] {
  const aligned: AlignedText[] = []
  const lineUp = (from: readonly string[], to: readonly string[]): void => {
    if (from.length !== to.length) return
    from.forEach((text, index) => {
      const other = to[index]
      if (other !== undefined) aligned.push({ from: text, to: other, cut: false })
    })
  }
  if (base.rules.length === head.rules.length) {
    base.rules.forEach((rule, index) => {
      const other = head.rules[index]
      if (other === undefined) return
      for (const [from, to] of textsLinedUp(rule, other)) {
        if (from === null || to === null) continue
        const was = visible(from)
        const is = visible(to)
        aligned.push({ from: was.text, to: is.text, cut: was.cut || is.cut })
      }
    })
  }
  lineUp(localEffectTargets(base), localEffectTargets(head))
  lineUp(
    base.calls.map((call) => normalizeFingerprintString(call.target)),
    head.calls.map((call) => normalizeFingerprintString(call.target)),
  )
  return aligned
}

/** Each text of `rule` with the one `other` holds in its place, `null` where a side holds none. */
function textsLinedUp(rule: Rule, other: Rule): [string | null, string | null][] {
  const was = rule.given ?? []
  const is = other.given ?? []
  return [
    ...RULE_TEXT_FIELDS.map((field): [string | null, string | null] => [rule[field], other[field]]),
    ...Array.from(
      { length: Math.max(was.length, is.length) },
      (_, index): [string | null, string | null] => [was[index] ?? null, is[index] ?? null],
    ),
  ]
}

/**
 * The member-of-this pairs two texts differ in, where every other difference is a name too, read
 * alike on both sides. A cut text's last token may be part of a longer one, so it is left out.
 */
function renamesLinedUp(
  from: readonly Token[],
  to: readonly Token[],
  cut: boolean,
): [string, string][] {
  if (!cut && from.length !== to.length) return []
  const compared = cut ? Math.min(from.length, to.length) - 1 : from.length
  const renamed: [string, string][] = []
  for (let index = 0; index < compared; index++) {
    const token = from[index]
    const other = to[index]
    if (token === undefined || other === undefined) return []
    if (token.text === other.text) continue
    if (token.reading === null || token.reading !== other.reading) return []
    if (token.reading === "member-of-this") renamed.push([token.text, other.text])
  }
  return renamed
}

function parameterRenames(base: IRSymbol, head: IRSymbol): Rename[] {
  const was = base.signature ?? null
  const is = head.signature ?? null
  if (was === null || is === null || was.inputs.length !== is.inputs.length) return []
  return was.inputs.flatMap((input, index): Rename[] => {
    const other = is.inputs[index]
    if (other === undefined || input.name === other.name) return []
    const sameForm =
      input.bindings === undefined &&
      other.bindings === undefined &&
      sameType(was, input.type, is, other.type) &&
      (input.optional ?? false) === (other.optional ?? false) &&
      (input.rest ?? false) === (other.rest ?? false)
    if (!sameForm || !isPlainName(input.name) || !isPlainName(other.name)) return []
    return [parameterRename(input.name, other.name)]
  })
}

function isPlainName(name: string): boolean {
  return isIdentifierName(name) && !name.startsWith("#")
}

function unambiguous(candidates: readonly Rename[]): Rename[] {
  const kept: Rename[] = []
  const targets = new Map<string, Set<string>>()
  const sources = new Map<string, Set<string>>()
  for (const rename of candidates) {
    addTo(targets, `${rename.reading}\0${rename.from}`, rename.to)
    addTo(sources, `${rename.reading}\0${rename.to}`, rename.from)
  }
  const seen = new Set<string>()
  for (const rename of candidates) {
    const from = `${rename.reading}\0${rename.from}`
    if (seen.has(from)) continue
    seen.add(from)
    const single =
      targets.get(from)?.size === 1 && sources.get(`${rename.reading}\0${rename.to}`)?.size === 1
    if (single) kept.push(rename)
  }
  return kept
}

function readingsIn(
  texts: readonly string[],
  tokens: (text: string) => readonly Token[],
): Map<ReadingKind, Set<string>> {
  const read = new Map<ReadingKind, Set<string>>()
  for (const text of texts) {
    for (const token of tokens(text)) {
      if (token.reading !== null) addTo(read, token.reading, token.text)
    }
  }
  return read
}

function rewriter(
  renames: readonly Rename[],
  tokens: (text: string) => readonly Token[],
): (text: string) => string {
  const renamed = new Map<ReadingKind, Map<string, string>>()
  for (const rename of renames) {
    const byName = renamed.get(rename.reading) ?? new Map<string, string>()
    byName.set(rename.from, rename.to)
    renamed.set(rename.reading, byName)
  }
  return (text) => substitute(text, tokens(text), renamed)
}

/** Whether the base, its names rewritten, reads as the head does on every input of `logic`. */
function readsAlike(base: IRSymbol, head: IRSymbol, rewrite: (text: string) => string): boolean {
  if (base.rules.length !== head.rules.length) return false
  const rewritten: IRSymbol = {
    ...base,
    rules: [],
    effects: base.effects.map((effect) => ({ ...effect, target: rewrite(effect.target) })),
    ...(base.middleware === undefined ? {} : { middleware: base.middleware.map(rewrite) }),
  }
  if (logicFingerprint(rewritten) !== logicFingerprint({ ...head, rules: [] })) return false
  return base.rules.every((rule, index) => {
    const other = head.rules[index]
    return other !== undefined && rulesAlike(rule, other, rewrite)
  })
}

function rulesAlike(rule: Rule, other: Rule, rewrite: (text: string) => string): boolean {
  if (!textsLinedUp(rule, other).every(([from, to]) => textsAlike(from, to, rewrite))) return false
  return (
    hashCanonicalObject(untexted(canonicalLogicRule(rule))) ===
    hashCanonicalObject(untexted(canonicalLogicRule(other)))
  )
}

function untexted(rule: LogicRule): Omit<LogicRule, RuleTextField | "given"> {
  const { condition: _condition, what: _what, expr: _expr, given: _given, ...rest } = rule
  return rest
}

/**
 * Whether the head's text is the base's with the renames written in. A text cut at the limit is
 * all `logic` reads of it, so the head's must be read whole off the base's: a base cut where the
 * head is not, or cut shorter than the head shows once rewritten, leaves part of it unread.
 */
function textsAlike(
  from: string | null,
  to: string | null,
  rewrite: (text: string) => string,
): boolean {
  if (from === null || to === null) return from === to
  const base = visible(from)
  const head = visible(to)
  const rewritten = rewrite(base.text)
  if (head.cut) return rewritten.startsWith(head.text)
  return !base.cut && rewritten === head.text
}

function visible(text: string): { readonly text: string; readonly cut: boolean } {
  const cut = text.endsWith(ELLIPSIS) && Array.from(text).length === CUT_LENGTH
  return {
    text: normalizeFingerprintString(cut ? text.slice(0, -ELLIPSIS.length) : text),
    cut,
  }
}

function logicTexts(symbol: IRSymbol): string[] {
  return [
    ...symbol.rules.flatMap((rule) =>
      textsLinedUp(rule, rule).flatMap(([text]) => (text === null ? [] : [visible(text).text])),
    ),
    ...symbol.effects.map((effect) => effect.target),
    ...(symbol.middleware ?? []),
  ]
}

function textsOf(symbol: IRSymbol): string[] {
  return [
    ...logicTexts(symbol),
    ...symbol.calls.map((call) => normalizeFingerprintString(call.target)),
  ]
}

function localEffectTargets(symbol: IRSymbol): string[] {
  return symbol.effects
    .filter((effect) => effect.propagated !== true)
    .map((effect) => normalizeFingerprintString(effect.target))
}

function sortedRecords(renames: readonly Rename[]): LogicRename[] {
  return renames
    .map((rename) => rename.record)
    .sort(
      (a, b) =>
        compareCodeUnit(a.from, b.from) ||
        compareCodeUnit(a.to, b.to) ||
        compareCodeUnit(a.kind, b.kind),
    )
}

function scopePairKey(scopes: ScopePair): string {
  return `${scopes.base.key}\0${scopes.head.key}`
}

function memberOf(scope: Scope, name: string): string {
  return `${scope.ownerName}${scope.separator}${name}`
}

function qualifiedNameOf(symbol: IRSymbol): string {
  return symbol.id.slice(symbol.id.indexOf("#") + 1)
}

/** The id of the top-level Symbol that `id` names or is a member of. */
function topLevelIdOf(id: string): string {
  const hash = id.indexOf("#") + 1
  const qualifiedName = id.slice(hash)
  const ends = [qualifiedName.indexOf(INSTANCE), qualifiedName.indexOf(STATIC)].filter(
    (at) => at > 0,
  )
  return ends.length === 0 ? id : id.slice(0, hash + Math.min(...ends))
}

function leadingName(target: string): string {
  const end = target.indexOf(INSTANCE)
  return end < 0 ? target : target.slice(0, end)
}

function lastSegment(qualifiedName: string): string {
  const owner = ownerPart(qualifiedName)
  if (owner === "") return qualifiedName
  const separator = qualifiedName.startsWith(STATIC, owner.length) ? STATIC : INSTANCE
  return qualifiedName.slice(owner.length + separator.length)
}

function memberName(symbol: IRSymbol): string {
  return lastSegment(qualifiedNameOf(symbol))
}

function memoize(read: (text: string) => Token[]): (text: string) => readonly Token[] {
  const known = new Map<string, readonly Token[]>()
  return (text) => {
    const found = known.get(text)
    if (found !== undefined) return found
    const tokens = read(text)
    known.set(text, tokens)
    return tokens
  }
}

function addTo<K, V>(table: Map<K, Set<V>>, key: K, value: V): void {
  const values = table.get(key)
  if (values === undefined) table.set(key, new Set([value]))
  else values.add(value)
}
