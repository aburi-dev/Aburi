import {
  compareCodeUnit,
  logicFingerprint,
  normalizeFingerprintString,
  RULE_TEXT_LIMIT,
} from "@aburi/core"
import type { Symbol as IRSymbol, LogicRename, Rule } from "@aburi/types"
import type { SymbolPair } from "../match"
import { ownerPart } from "../similarity"
import { isIdentifierName, type ReadingKind, substitute, type Token, tokenize } from "./readings"

/** The renames that alone account for a pair's logic change, empty where none does. */
export type LogicRenameExplainer = (pair: SymbolPair) => LogicRename[]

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
  readonly separator: string
  readonly key: string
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

const RULE_TEXT_FIELDS = ["condition", "what", "expr"] as const satisfies readonly (keyof Rule)[]
const ELLIPSIS = "..."
const CUT_LENGTH = RULE_TEXT_LIMIT + ELLIPSIS.length

export function logicRenameExplainer(
  baseSymbols: readonly IRSymbol[],
  headSymbols: readonly IRSymbol[],
  pairs: readonly SymbolPair[],
): LogicRenameExplainer {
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

  return (pair) => {
    if (pair.base.fingerprint.logic === pair.head.fingerprint.logic) return []
    const scopes = scopesOf(pair)
    const candidates = [
      ...(scopes === null ? [] : [...symbols.membersOf(scopes), ...fieldRenamesBetween(scopes)]),
      ...symbols.topLevelFor(pair),
      ...parameterRenames(pair.base, pair.head),
    ]
    if (candidates.length === 0) return []
    const read = readingsIn(logicTexts(pair.base), tokens)
    const used = unambiguous(candidates).filter(
      (rename) => read.get(rename.reading)?.has(rename.from) === true,
    )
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
}

type ScopePair = { readonly base: Scope; readonly head: Scope }

/** A pair's two scopes, where the classes they belong to were paired and share a `static`-ness. */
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
  /** The top-level Symbols paired under another name that `pair` sits beside or calls. */
  topLevelFor(pair: SymbolPair): Rename[]
  pairsIn(scopes: ScopePair): readonly SymbolPair[]
}

function renamedSymbols(
  pairs: readonly SymbolPair[],
  scopesOf: (pair: SymbolPair) => ScopePair | null,
): RenamedSymbols {
  const members = new Map<string, Rename[]>()
  const pairsInScopes = new Map<string, SymbolPair[]>()
  const topLevel: TopLevelRename[] = []
  for (const pair of pairs) {
    const scopes = scopesOf(pair)
    if (scopes !== null) appendTo(pairsInScopes, scopePairKey(scopes), pair)
    const from = qualifiedNameOf(pair.base)
    const to = qualifiedNameOf(pair.head)
    const fromName = lastSegment(from)
    const toName = lastSegment(to)
    if (fromName === toName || !isIdentifierName(fromName) || !isIdentifierName(toName)) continue
    const record: LogicRename = { kind: "symbol", from, to }
    if (ownerPart(from) === "" && ownerPart(to) === "") {
      topLevel.push({ ...pair, rename: { reading: "name", from: fromName, to: toName, record } })
    } else if (scopes !== null) {
      const rename: Rename = { reading: "member-of-this", from: fromName, to: toName, record }
      appendTo(members, scopePairKey(scopes), rename)
    }
  }
  const byBaseFile = new Map<string, TopLevelRename[]>()
  for (const rename of topLevel) appendTo(byBaseFile, rename.base.source.file, rename)
  const byBaseId = new Map(topLevel.map((rename) => [rename.base.id, rename]))
  return {
    membersOf: (scopes) => members.get(scopePairKey(scopes)) ?? [],
    pairsIn: (scopes) => pairsInScopes.get(scopePairKey(scopes)) ?? [],
    topLevelFor(pair) {
      if (topLevel.length === 0) return []
      const found = new Set<TopLevelRename>()
      for (const rename of byBaseFile.get(pair.base.source.file) ?? []) {
        if (rename.head.source.file === pair.head.source.file) found.add(rename)
      }
      const headCallees = new Set(pair.head.calls.map((call) => call.resolved))
      for (const call of pair.base.calls) {
        const rename = call.resolved === null ? undefined : byBaseId.get(call.resolved)
        if (rename !== undefined && headCallees.has(rename.head.id)) found.add(rename)
      }
      return [...found].map(({ rename }) => rename)
    },
  }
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
  const separator = qualifiedName.startsWith("::", ownerName.length) ? "::" : "."
  return { owner, ownerName, separator, key: `${owner.id}${separator}` }
}

/**
 * A data field is no Symbol, so nothing pairs it: its rename is read off the class's members, and
 * taken only where the two sides line up on it alone.
 */
function renamedFields(
  scopes: ScopePair,
  base: Side,
  head: Side,
  pairs: readonly SymbolPair[],
  tokens: (text: string) => readonly Token[],
): Rename[] {
  const baseMembers = base.members(scopes.base)
  const headMembers = head.members(scopes.head)
  const declared = new Set([...baseMembers, ...headMembers].map((symbol) => memberName(symbol)))
  const baseReads = membersReadOfThis([scopes.base.owner, ...baseMembers], tokens)
  const headReads = membersReadOfThis([scopes.head.owner, ...headMembers], tokens)
  const gone = new Set([...baseReads].filter((name) => !headReads.has(name) && !declared.has(name)))
  const fresh = new Set(
    [...headReads].filter((name) => !baseReads.has(name) && !declared.has(name)),
  )
  if (gone.size === 0 || fresh.size === 0) return []

  const forward = new Map<string, Set<string>>()
  const backward = new Map<string, Set<string>>()
  for (const pair of pairs) {
    for (const { from, to, cut } of alignedTexts(pair.base, pair.head)) {
      for (const [was, is] of renamesLinedUp(tokens(from), tokens(to), cut)) {
        if (!gone.has(was) || !fresh.has(is)) continue
        addTo(forward, was, is)
        addTo(backward, is, was)
      }
    }
  }
  const renames: Rename[] = []
  for (const [from, targets] of forward) {
    const [to] = targets
    if (targets.size !== 1 || to === undefined || backward.get(to)?.size !== 1) continue
    renames.push({
      reading: "member-of-this",
      from,
      to,
      record: {
        kind: "field",
        from: `${scopes.base.ownerName}${scopes.base.separator}${from}`,
        to: `${scopes.head.ownerName}${scopes.head.separator}${to}`,
      },
    })
  }
  return renames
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

/**
 * The texts the two sides hold in the same place, where they hold as many: rules by position,
 * the body's own effects and the calls in order.
 */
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
      for (const field of RULE_TEXT_FIELDS) {
        const from = rule[field]
        const to = other[field]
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
  const from = base.signature?.inputs ?? []
  const to = head.signature?.inputs ?? []
  if (from.length !== to.length) return []
  return from.flatMap((input, index): Rename[] => {
    const other = to[index]
    if (other === undefined || input.name === other.name) return []
    const sameForm =
      input.bindings === undefined &&
      other.bindings === undefined &&
      input.type === other.type &&
      (input.optional ?? false) === (other.optional ?? false) &&
      (input.rest ?? false) === (other.rest ?? false)
    if (!sameForm || !isPlainName(input.name) || !isPlainName(other.name)) return []
    const record: LogicRename = { kind: "parameter", from: input.name, to: other.name }
    return [{ reading: "name", from: input.name, to: other.name, record }]
  })
}

function isPlainName(name: string): boolean {
  return isIdentifierName(name) && !name.startsWith("#")
}

/** Leaves out a name renamed two ways, and two names renamed into one. */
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

/**
 * Whether the base, its names rewritten, reads as the head does on every input of `logic`. A rule
 * string cut at the limit is compared as far as both sides show it, as far as `logic` reads it.
 */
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
    return (
      other !== undefined &&
      rule.type === other.type &&
      (rule.loopKind ?? null) === (other.loopKind ?? null) &&
      RULE_TEXT_FIELDS.every((field) => textsAlike(rule[field], other[field], rewrite))
    )
  })
}

function textsAlike(
  from: string | null,
  to: string | null,
  rewrite: (text: string) => string,
): boolean {
  if (from === null || to === null) return from === to
  const base = visible(from)
  const head = visible(to)
  const rewritten = rewrite(base.text)
  if (!base.cut && !head.cut) return rewritten === head.text
  if (base.cut && head.cut) {
    return rewritten.startsWith(head.text) || head.text.startsWith(rewritten)
  }
  return base.cut ? head.text.startsWith(rewritten) : rewritten.startsWith(head.text)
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
      RULE_TEXT_FIELDS.flatMap((field) => {
        const text = rule[field]
        return text === null ? [] : [visible(text).text]
      }),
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

function qualifiedNameOf(symbol: IRSymbol): string {
  return symbol.id.slice(symbol.id.indexOf("#") + 1)
}

function lastSegment(qualifiedName: string): string {
  const owner = ownerPart(qualifiedName)
  if (owner === "") return qualifiedName
  return qualifiedName.slice(owner.length + (qualifiedName.startsWith("::", owner.length) ? 2 : 1))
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

function appendTo<K, V>(table: Map<K, V[]>, key: K, value: V): void {
  const values = table.get(key)
  if (values === undefined) table.set(key, [value])
  else values.push(value)
}

function addTo<K, V>(table: Map<K, Set<V>>, key: K, value: V): void {
  const values = table.get(key)
  if (values === undefined) table.set(key, new Set([value]))
  else values.add(value)
}
