import {
  type Call,
  type Confidence,
  type Decorator,
  type Dependency,
  type DependencyEndpoint,
  type Effect,
  type EndpointProtocol,
  type EndpointRequest,
  type Fingerprint,
  type Symbol as IRSymbol,
  lastSegment,
  type Rule,
  type Signature,
} from "@aburi/types"

/** A code fragment longer than this is a fenced block, so PR comments stay compact. */
export const INLINE_CODE_MAX_LENGTH = 80

/** The revision a location is read in. */
export type Revision = "base" | "head"

/** `L<n>`, or `base L<n>`: a base line written bare reads as the head's, which a diff's lines are. */
export function lineNumber(line: number, revision: Revision = "head"): string {
  return revision === "base" ? `base L${line}` : `L${line}`
}

/** How many errors a parse recovered from, and where the first is. */
export function parseErrors(count: number, first: string): string {
  return count === 1 ? `1 parse error at ${first}` : `${count} parse errors, the first at ${first}`
}

/** The endpoint a request asks for or a route serves. */
export type EndpointParts = Readonly<Pick<EndpointRequest, "protocol" | "method" | "path">>

const PROTOCOL_LABELS: ReadonlyMap<EndpointProtocol, string> = new Map<EndpointProtocol, string>([
  ["http", "HTTP"],
  ["trpc", "tRPC"],
])

/**
 * `HTTP POST /x`, its method and path passed through `code`. A protocol a later producer adds is
 * written as the IR holds it.
 */
export function endpointWords(
  endpoint: EndpointParts,
  code: (text: string) => string = (text) => text,
): string {
  const protocol = PROTOCOL_LABELS.get(endpoint.protocol) ?? endpoint.protocol
  return `${protocol} ${code(`${endpoint.method} ${endpoint.path}`)}`
}

export function confidenceBadge(value: Confidence): string {
  if (value === "high") return ""
  return ` ⚠ ${value}`
}

export function codeFragment(
  source: string,
  options: { forceFence?: boolean; indent?: string } = {},
): string {
  const forceFence = options.forceFence ?? false
  const indent = options.indent ?? ""
  if (!forceFence && fitsInline(source)) return inlineCode(source)
  return `\n${fencedBlock(source, indent)}\n`
}

export function fitsInline(value: string): boolean {
  return !value.includes("\n") && value.length <= INLINE_CODE_MAX_LENGTH
}

export const LINE_ENDING: RegExp = /\r\n|\r|\n/

export function fencedBlock(source: string, indent = "", info = ""): string {
  const fence = "`".repeat(Math.max(MIN_BLOCK_FENCE, longestBacktickRun(source) + 1))
  // A blank line stays empty: indenting it would write trailing whitespace a linter reports.
  const body = source
    .split(new RegExp(LINE_ENDING, "g"))
    .map((line) => (line === "" ? "" : `${indent}${line}`))
    .join("\n")
  return `${indent}${fence}${info}\n${body}\n${indent}${fence}`
}

/** CommonMark's own minimum; `fencedBlock` only ever goes above it. */
const MIN_BLOCK_FENCE = 3

/** Two spaces: the content column of a `- ` list item. */
const LIST_ITEM_INDENT = "  "

/** One GFM row. Every cell is escaped here and nowhere else, so none is escaped twice or not at all. */
export function tableRow(cells: readonly string[]): string {
  return `| ${cells.map(tableCell).join(" | ")} |`
}

/** A header row with its delimiter row, emitted together so their column counts cannot drift. */
export function tableHeader(cells: readonly string[]): string[] {
  return [tableRow(cells), `|${cells.map(() => "---").join("|")}|`]
}

/**
 * Makes a cell that reads as `text` reads outside a table. GFM takes the backslash off every `\|` in
 * a row before it reads the cell, code spans included, so every pipe gets one.
 */
export function tableCell(text: string): string {
  let cell = ""
  let at = 0
  for (const span of codeSpans(text)) {
    cell += textInCell(text.slice(at, span.start)) + codeInCell(text.slice(span.start, span.end))
    at = span.end
  }
  return (cell + textInCell(text.slice(at))).replaceAll("|", "\\|")
}

/**
 * A row ends at a line ending, so it becomes `<br>`. The backslash that makes one a hard break goes:
 * `<br>` is a break already, and `\<` would show the tag as text.
 */
function textInCell(text: string): string {
  return text.replace(
    new RegExp(`(\\\\*)(?:${LINE_ENDING.source})`, "g"),
    (_line: string, slashes: string) => `${slashes.slice(slashes.length % 2)}<br>`,
  )
}

/** CommonMark reads a line ending inside a code span as a space. */
function codeInCell(span: string): string {
  return span.replace(new RegExp(LINE_ENDING, "g"), " ")
}

interface Span {
  start: number
  end: number
}

/**
 * Where CommonMark finds code spans in `text`, each from its opening backtick run past its closing
 * one. Raw HTML and autolinks, which take precedence over a backtick inside them, are not read: a
 * span found there only writes a line ending as a space rather than `<br>`.
 */
function codeSpans(text: string): Span[] {
  const spans: Span[] = []
  // An escape pair is matched as one, so a backtick a backslash escapes opens nothing.
  const opener = /\\[!-/:-@[-`{-~]|`+/g
  for (let open = opener.exec(text); open !== null; open = opener.exec(text)) {
    const fence = open[0]
    if (fence.startsWith("\\")) continue
    // Backslashes are literal inside the span, so the closer is the next run of exactly this length.
    const closer = new RegExp(`(?<!\`)${fence}(?!\`)`, "g")
    closer.lastIndex = opener.lastIndex
    if (closer.exec(text) === null) continue
    spans.push({ start: open.index, end: closer.lastIndex })
    opener.lastIndex = closer.lastIndex
  }
  return spans
}

function longestBacktickRun(text: string): number {
  let longest = 0
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length)
  return longest
}

export function appendAll<T>(target: T[], items: readonly T[]): void {
  for (const item of items) target.push(item)
}

export const EMPTY_VALUE = "(empty)"

export function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** `a`, `a and b`, `a, b and c`. */
export function joinWithAnd(parts: readonly string[]): string {
  if (parts.length <= 2) return parts.join(" and ")
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`
}

export function inlineCode(value: string): string {
  const collapsed = value.replace(new RegExp(`\\s*(?:${LINE_ENDING.source})\\s*`, "g"), " ")
  if (collapsed.length === 0) return EMPTY_VALUE
  const fence = "`".repeat(longestBacktickRun(collapsed) + 1)
  const edge = `${collapsed.at(0)}${collapsed.at(-1)}`
  // CommonMark strips a space off each end only when both ends have one and the span is not spaces
  // alone, which it keeps whole.
  const pad = (edge.includes("`") || edge.includes(" ")) && !/^ +$/.test(collapsed) ? " " : ""
  return `${fence}${pad}${collapsed}${pad}${fence}`
}

export function joinCode(items: readonly string[]): string {
  return items.map((item) => inlineCode(item)).join(", ")
}

export function requireDropReason(symbol: {
  id: string
  dropped: boolean
  dropReason: string | null | undefined
}): string {
  if (symbol.dropReason === null || symbol.dropReason === undefined || symbol.dropReason === "") {
    throw new ProjectionInvariantError("dropReason", `Symbol(id=${symbol.id}, dropped=true)`)
  }
  return symbol.dropReason
}

export function droppedFoldout(entries: readonly string[]): string {
  if (entries.length === 0) return ""
  const body = entries.map((line) => `- ${line}`).join("\n")
  return [
    "## Dropped",
    "",
    "<details>",
    `<summary>${entries.length} dropped symbols</summary>`,
    "",
    body,
    "",
    "</details>",
    "",
  ].join("\n")
}

export function decoratorRows(decorators: readonly Decorator[]): string[] {
  const parts = splitDecorators(decorators)
  const rows: string[] = []
  if (parts.boundary !== null) rows.push(`**Boundary**: ${parts.boundary}`)
  if (parts.regular !== null) rows.push(`**Decorators**: ${parts.regular}`)
  return rows
}

export interface DecoratorLists {
  boundary: string | null
  regular: string | null
}

export function splitDecorators(decorators: readonly Decorator[]): DecoratorLists {
  if (decorators.length === 0) return { boundary: null, regular: null }
  const boundary = decorators.filter((d) => d.boundary)
  const regular = decorators.filter((d) => !d.boundary)
  return {
    boundary: boundary.length === 0 ? null : renderDecoratorList(boundary),
    regular: regular.length === 0 ? null : renderDecoratorList(regular),
  }
}

export function renderDecoratorList(decorators: readonly Decorator[]): string {
  return decorators.map((d) => inlineCode(`@${d.raw}`)).join(" ")
}

export function signatureLine(signature: Signature): string
export function signatureLine(signature: Signature | null | undefined): string | null
export function signatureLine(signature: Signature | null | undefined): string | null {
  if (signature === null || signature === undefined) return null
  const inputs = signature.inputs.map(formatInput).join(", ")
  // An empty list means nothing was written or inferred, which is not `void`.
  const outputs = signature.outputs.length > 0 ? `: ${signature.outputs.join(" | ")}` : ""
  const throwsPart = signature.throws.length > 0 ? ` throws ${joinCode(signature.throws)}` : ""
  const receiver =
    signature.receiver === undefined ? "" : ` receiver ${inlineCode(signature.receiver)}`
  const asyncBadge = signature.async ? " ⚡async" : ""
  const genBadge = signature.generator ? " *generator*" : ""
  const typeParams =
    signature.typeParameters.length > 0 ? typeParametersText(signature.typeParameters) : ""
  return `${inlineCode(`${typeParams}(${inputs})${outputs}`)}${throwsPart}${receiver}${asyncBadge}${genBadge}`
}

export function overloadRows(signature: Signature | null | undefined): string[] {
  return (signature?.overloads ?? []).map((overload) => `- ${signatureLine(overload)}`)
}

export function typeParametersText(typeParameters: readonly string[]): string {
  return `<${typeParameters.join(",")}>`
}

export function ruleRow(rule: Rule, revision: Revision = "head"): string[] {
  const given = (rule.given ?? []).flatMap((text) =>
    fitsInline(text)
      ? [`${LIST_ITEM_INDENT}- given ${inlineCode(text)}`]
      : [
          `${LIST_ITEM_INDENT}- given:`,
          ...fencedBlock(text, LIST_ITEM_INDENT.repeat(2)).split("\n"),
        ],
  )
  return [...payloadRows(rule, revision), ...given]
}

function payloadRows(rule: Rule, revision: Revision): string[] {
  const { type } = rule
  const at = lineNumber(rule.line, revision)
  switch (type) {
    case "guard":
    case "branch":
    case "switch":
    case "case":
    case "match":
      return payloadRow(type, requireNonNull(rule, "condition"), at)
    case "throw":
      return payloadRow(type, requireNonNull(rule, "what"), at)
    case "return":
    case "value":
    case "propagate":
    case "defer":
    case "spawn":
      return payloadRow(type, requireNonNull(rule, "expr"), at)
    case "loop": {
      const loopKind = inlineCode(requireNonNull(rule, "loopKind"))
      if (rule.condition === null) {
        return [`- ${ruleRowText({ type, payload: null, loopKind, at })}`]
      }
      return payloadRow(type, rule.condition, at, loopKind)
    }
    case "try":
      return [`- ${ruleRowText({ type, payload: null, loopKind: null, at })}`]
    default:
      return assertNeverRule(rule)
  }
}

interface RuleRowParts {
  readonly type: string
  readonly payload: string | null
  readonly loopKind: string | null
  /** The rule's line, as `lineNumber` writes it. */
  readonly at: string
}

function ruleRowText(parts: RuleRowParts): string {
  const payload = parts.payload === null ? "" : `: ${parts.payload}`
  const loopKind = parts.loopKind === null ? "" : ` (${parts.loopKind})`
  return `${parts.type}${payload}${loopKind} (${parts.at})`
}

function payloadRow(
  type: string,
  value: string,
  at: string,
  loopKind: string | null = null,
): string[] {
  if (fitsInline(value)) {
    return [`- ${ruleRowText({ type, payload: inlineCode(value), loopKind, at })}`]
  }
  const kind = loopKind === null ? "" : ` (${loopKind})`
  return [`- ${type}${kind} (${at}):`, ...fencedBlock(value, LIST_ITEM_INDENT).split("\n")]
}

export class ProjectionInvariantError extends Error {
  readonly field: string
  readonly subject: string
  constructor(field: string, subject: string) {
    super(`markdown-projection invariant violated: ${field} required on ${subject}`)
    this.name = "ProjectionInvariantError"
    this.field = field
    this.subject = subject
  }
}

// Unlike `dropReason`, `condition` / `what` / `expr` carry no `minLength` in the schema, so an empty
// payload is a valid document and renders; only a missing one is refused.
function requireNonNull(rule: Rule, field: "condition" | "what" | "expr" | "loopKind"): string {
  const value = rule[field]
  if (value === null || value === undefined) {
    throw new ProjectionInvariantError(field, `Rule(type=${rule.type}, line=${rule.line})`)
  }
  return value
}

function assertNeverRule(rule: Rule): never {
  const exhaustive: never = rule.type as never
  throw new ProjectionInvariantError("type", `Rule(type=${JSON.stringify(exhaustive)})`)
}

/** A `create` can write every column of a table. */
const CLAUSES_LISTED = 12

/** What an effect's call asks for besides its target, set after it: ` (where.id, limit)`. */
export function clausesSuffix(clauses: readonly string[] | undefined): string {
  if (clauses === undefined || clauses.length === 0) return ""
  const listed = clauses.slice(0, CLAUSES_LISTED)
  const left = clauses.length - listed.length
  return ` (${listed.join(", ")}${left === 0 ? "" : `, and ${left} more`})`
}

export function effectRow(eff: Effect, revision: Revision = "head"): string {
  return `- ${effectRowText({
    id: eff.id,
    target: inlineCode(`${eff.target}${clausesSuffix(eff.clauses)}`),
    origin: effectOrigin(eff, revision),
    plugin: eff.plugin,
    badge: confidenceBadge(eff.confidence),
  })}`
}

export function propagatedFromSuffix(derivedFrom: readonly string[]): string {
  if (derivedFrom.length === 0) {
    throw new ProjectionInvariantError("derivedFrom", "propagated Effect")
  }
  return `[propagated from ${joinCode(derivedFrom)}]`
}

export function orderEffects(effects: readonly Effect[]): Effect[] {
  const locals = effects
    .filter((e) => e.propagated !== true)
    .sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
  const propagated = effects.filter((e) => e.propagated === true).sort(compareEffectIdentity)
  return [...locals, ...propagated]
}

export function ownEffectIds(symbol: Pick<IRSymbol, "effects">): Set<string> {
  return new Set(symbol.effects.flatMap((e) => (e.propagated === true ? [] : [e.id])))
}

export function compareEffectIdentity(a: Effect, b: Effect): number {
  return compareStrings(a.id, b.id) || compareStrings(a.target, b.target)
}

interface EffectRowParts {
  readonly id: string
  readonly target: string
  readonly origin: string
  readonly plugin: string | null
  readonly badge: string
}

function effectRowText(parts: EffectRowParts): string {
  const plugin = parts.plugin === null ? "" : ` [${parts.plugin}]`
  return `${parts.id}: ${parts.target} ${parts.origin}${plugin}${parts.badge}`
}

function effectOrigin(
  eff: {
    readonly line?: number | undefined
    readonly propagated?: boolean | undefined
    readonly derivedFrom?: readonly string[] | undefined
  },
  revision: Revision,
): string {
  if (eff.propagated === true) return propagatedFromSuffix(eff.derivedFrom ?? [])
  if (eff.line === undefined) throw new ProjectionInvariantError("line", "local Effect")
  return `(${lineNumber(eff.line, revision)})`
}

const TARGET_LIMIT = 120
const REPEATED_SEGMENT = /(?<=^|\.|::)([^.:]+)(?:(?:\.|::)\1){2,}(?=\.|::|$)/g

/**
 * A call target as a page writes it. Each call of a builder chain is named with every call before
 * it, so a repeated segment is counted, and a target still too long keeps its start and the member
 * it calls.
 */
export function targetText(target: string): string {
  const folded = target.replace(
    REPEATED_SEGMENT,
    (run, segment: string) => `${segment}×${run.split(/\.|::/).length}`,
  )
  const chars = Array.from(folded)
  if (chars.length <= TARGET_LIMIT) return folded
  const called = Array.from(lastSegment(folded)).slice(0, TARGET_LIMIT)
  return [...chars.slice(0, TARGET_LIMIT - called.length), "...", ...called].join("")
}

export function callRow(call: Call): string {
  return `- ${callRowText(call)}`
}

type CallSite = { readonly target: string; readonly line: number }

/** How a page writes a target: as `targetText` shortens it, or whole. */
export type WriteTarget = (target: string) => string

export const wholeTarget: WriteTarget = (target) => target

export function callRowText(call: CallSite, writeTarget: WriteTarget = targetText): string {
  return `${inlineCode(writeTarget(call.target))} (${lineNumber(call.line)})`
}

/** Each target with the lines it is called on, in the order of the first. */
function linesByTarget(
  calls: readonly CallSite[],
  writeTarget: WriteTarget,
): Map<string, number[]> {
  return groupLines(calls, (call) => writeTarget(call.target))
}

function groupLines<T extends CallSite>(
  calls: readonly T[],
  keyOf: (call: T) => string,
): Map<string, number[]> {
  const grouped = new Map<string, number[]>()
  for (const call of [...calls].sort((a, b) => a.line - b.line)) {
    const key = keyOf(call)
    const lines = grouped.get(key) ?? []
    lines.push(call.line)
    grouped.set(key, lines)
  }
  return grouped
}

/** What a page says of a function the caller hands to another call rather than calls. */
export const PASSED = "passed by reference"

/** A body that logs ten times would otherwise list `log` ten times, a line apart. */
export function groupedCallRows(
  calls: readonly Call[],
  revision: Revision = "head",
  writeTarget: WriteTarget = targetText,
): string[] {
  const written = (call: Call): string =>
    `- ${inlineCode(writeTarget(call.target))}${call.passed === true ? ` ${PASSED}` : ""}`
  return [...groupLines(calls, written)].map(
    ([row, lines]) =>
      `${row} (${[...new Set(lines)].map((line) => lineNumber(line, revision)).join(", ")})`,
  )
}

/** A change is read beside the source diff, which has the lines; the targets are what it adds. */
export function callTargetsInline(calls: readonly CallSite[]): string {
  return [...linesByTarget(calls, targetText)]
    .map(([target, lines]) =>
      lines.length === 1 ? inlineCode(target) : `${inlineCode(target)} ×${lines.length}`,
    )
    .join(", ")
}

export function fingerprintLine(fp: Fingerprint): string | null {
  if (isZeroFingerprint(fp)) return null
  return `<sub>api=${inlineCode(fp.api)} logic=${inlineCode(fp.logic)} syntax=${inlineCode(fp.syntax)}</sub>`
}

function isZeroFingerprint(fp: Fingerprint): boolean {
  return (
    fp.api === ZERO_FINGERPRINT && fp.logic === ZERO_FINGERPRINT && fp.syntax === ZERO_FINGERPRINT
  )
}

const ZERO_FINGERPRINT = "000000000000"

export function symbolHeading(symbol: IRSymbol): string {
  return `#### ${symbolTitle(symbol)}`
}

export function symbolTitle(symbol: IRSymbol): string {
  return `${inlineCode(symbol.name)} *(${symbol.kind})*${confidenceBadge(symbol.confidence)}`
}

export function orderSymbolsWithinFile(symbols: readonly IRSymbol[]): IRSymbol[] {
  return [...symbols].sort(
    (a, b) => a.source.startLine - b.source.startLine || compareStrings(a.id, b.id),
  )
}

export function orderFilesAscending(files: readonly string[]): string[] {
  return [...files].sort(compareStrings)
}

export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortDependencies(deps: readonly Dependency[]): Dependency[] {
  return [...deps].sort(
    (a, b) =>
      compareStrings(a.from, b.from) || compareStrings(a.to, b.to) || compareStrings(a.via, b.via),
  )
}

export function renderDocument(lines: readonly string[]): string {
  const body = lines.join("\n").replace(/\n{3,}/g, "\n\n")
  return `${body.trimEnd()}\n`
}

const SYMBOL_ID_PATTERN = /^[a-z][a-z0-9]*:([^#]+)#(.+)$/

export function isSymbolIdEndpoint(endpoint: DependencyEndpoint): boolean {
  return SYMBOL_ID_PATTERN.test(endpoint)
}

export function symbolIdParts(
  endpoint: string,
): { readonly file: string; readonly name: string } | null {
  const match = SYMBOL_ID_PATTERN.exec(endpoint)
  if (match === null) return null
  const [, file = "", name = ""] = match
  return { file, name }
}

export function isSymbolEdge(dependency: Dependency): boolean {
  return isSymbolIdEndpoint(dependency.from) || isSymbolIdEndpoint(dependency.to)
}

export function formatInput(input: {
  name: string
  type: string
  optional?: boolean | undefined
  rest?: boolean | undefined
  modifiers?: readonly string[] | undefined
  decorators?: readonly string[] | undefined
}): string {
  const prefix = [
    ...(input.decorators ?? []).map((decorator) => `@${decorator}`),
    ...(input.modifiers ?? []),
  ]
  const name = `${input.rest === true ? "..." : ""}${input.name}${input.optional === true ? "?" : ""}`
  const head = prefix.length === 0 ? name : `${prefix.join(" ")} ${name}`
  return input.type === "" ? head : `${head}: ${input.type}`
}

/** The fewest trailing path segments that tell each file apart from the others listed with it. */
export function shortFileLabels(files: readonly string[]): Map<string, string> {
  const labels = new Map<string, string>()
  let unsettled = [...new Set(files)]
  for (let take = 1; unsettled.length > 0; take++) {
    const byTail = new Map<string, string[]>()
    for (const file of unsettled) {
      const tail = file.split("/").slice(-take).join("/")
      const group = byTail.get(tail)
      if (group === undefined) byTail.set(tail, [file])
      else group.push(file)
    }
    unsettled = []
    for (const [tail, group] of byTail) {
      for (const file of group) {
        if (group.length === 1 || tail === file) labels.set(file, tail)
        else unsettled.push(file)
      }
    }
  }
  return labels
}
