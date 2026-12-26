import type { Symbol as IRSymbol, SymbolId, ThisBinding } from "@aburi/types"
import { makeCallSiteKey, type ThisBindingSites, thisBindingOfSite } from "../call-site"
import { splitTargetSegments } from "../callgraph-scopes"
import { type MemberSeparator, memberSeparator, symbolIdParts, trySymbolId } from "../id"
import { compareCodeUnit } from "../order"
import type { LspClient, LspFailure } from "./client"
import type { EnrichmentTarget } from "./file-pass"
import { extractInferredThrowsFromHover, extractOwnerClassName } from "./hover-text"
import { findMethodColumn, maskStringsAndComments } from "./method-column"
import { requestHover } from "./requests"
import { countProducerRejection } from "./stats"

export interface HoverJob {
  symbolId: SymbolId
  callLine: number
  column: number
  target: string
  method: string
  receiverKind: "this" | "super"
  thisBinding: ThisBinding | null
}

export type Hover = { text: string } | null

/** What the pass reads of a hover: the class it names as the member's, and the types it says are thrown. */
export interface HoverReading {
  readonly owner: string | null
  readonly throws: readonly string[]
}

export function readHover(hover: Hover): HoverReading | null {
  return hover === null
    ? null
    : {
        owner: extractOwnerClassName(hover.text),
        throws: extractInferredThrowsFromHover(hover.text),
      }
}

export function buildHoverJobs(
  fileSymbols: readonly IRSymbol[],
  content: string,
  thisBindings: ThisBindingSites,
): HoverJob[] {
  const jobs: HoverJob[] = []
  const lines = content.split(/\r?\n/)
  const maskedLines = new Map<number, string>()
  for (const symbol of fileSymbols) {
    for (const call of symbol.calls) {
      if (call.resolved !== null || call.passed === true) continue
      const line = lines[call.line - 1]
      const [head, method, ...rest] = splitTargetSegments(call.target)
      if (line === undefined || method === undefined || rest.length > 0) continue
      if (head !== "this" && head !== "super") continue
      let masked = maskedLines.get(call.line)
      if (masked === undefined) {
        masked = maskStringsAndComments(line)
        maskedLines.set(call.line, masked)
      }
      const column = findMethodColumn(line, masked, head, method)
      if (column === null) continue
      jobs.push({
        symbolId: symbol.id,
        callLine: call.line,
        column,
        target: call.target,
        method,
        receiverKind: head,
        thisBinding: thisBindingOfSite(
          thisBindings,
          makeCallSiteKey(symbol.source.file, call.line, call.target),
        ),
      })
    }
  }
  return jobs.sort(
    (a, b) =>
      compareCodeUnit(a.symbolId, b.symbolId) ||
      a.callLine - b.callLine ||
      compareCodeUnit(a.target, b.target),
  )
}

export function requestJobHover(
  job: HoverJob,
  client: LspClient,
  uri: string,
  timeoutMs: number,
): Promise<Hover | LspFailure> {
  return requestHover(client, uri, { line: job.callLine - 1, character: job.column }, timeoutMs)
}

export function applyHover(
  job: HoverJob,
  hover: HoverReading | null,
  { workingById, receiverHints, stats }: EnrichmentTarget,
): void {
  const caller = workingById.get(job.symbolId)
  if (caller === undefined) return
  if (hover === null) {
    countProducerRejection(stats, "unparseableHover")
    return
  }
  const lookup: MemberLookup = {
    caller,
    method: job.method,
    separators: memberSeparators(caller, job.thisBinding),
  }
  const ownerClass = hover.owner === null ? null : findOwnerClass(lookup, hover.owner, workingById)
  if (ownerClass === null) {
    countProducerRejection(stats, "ownerClassNotFound")
    return
  }
  const memberId = findMemberSymbolId(lookup, ownerClass, workingById)
  if (memberId === null) {
    countProducerRejection(stats, "memberNotFound")
    return
  }
  stats.hintsProduced += 1
  const key = makeCallSiteKey(caller.source.file, job.callLine, job.target)
  if (!receiverHints.has(key)) {
    receiverHints.set(key, { kind: job.receiverKind, targetSymbolId: memberId })
  }
  if (hover.throws.length > 0 && caller.signature != null) {
    const merged = new Set([...(caller.signature.inferredThrows ?? []), ...hover.throws])
    caller.signature = { ...caller.signature, inferredThrows: [...merged].sort(compareCodeUnit) }
  }
}

interface MemberLookup {
  readonly caller: IRSymbol
  readonly method: string
  readonly separators: readonly MemberSeparator[]
}

// A hover names the class without its file, so a name several files declare is declined, not
// guessed. A dropped class holding the member can still be meant: a framework hint keeps methods.
function findOwnerClass(
  lookup: MemberLookup,
  className: string,
  workingById: Map<SymbolId, IRSymbol>,
): IRSymbol | null {
  const { caller } = lookup
  const callerId = symbolIdParts(caller.id)
  const ownId = callerId === null ? null : trySymbolId({ ...callerId, qualifiedName: className })
  const own = ownId === null ? undefined : workingById.get(ownId)
  if (own?.kind === "class") return own
  const named: IRSymbol[] = []
  for (const symbol of workingById.values()) {
    if (
      symbol.language === caller.language &&
      symbol.name === className &&
      symbol.kind === "class"
    ) {
      named.push(symbol)
    }
  }
  if (named.length === 1) return named[0] ?? null
  const owners = named.filter(
    (symbol) => symbol.dropped !== true || findMemberSymbolId(lookup, symbol, workingById) !== null,
  )
  return owners.length === 1 ? (owners[0] ?? null) : null
}

// Built from the class's id, as nothing binds `name` or `source.file` to it. A hover reads
// `Class.m` for either kind, and the other kind is never what `this.m` reaches.
function findMemberSymbolId(
  lookup: MemberLookup,
  ownerClass: IRSymbol,
  workingById: Map<SymbolId, IRSymbol>,
): SymbolId | null {
  const owner = symbolIdParts(ownerClass.id)
  if (owner === null) return null
  const found = lookup.separators.flatMap((separator) => {
    const id = trySymbolId({
      ...owner,
      qualifiedName: `${owner.qualifiedName}${separator}${lookup.method}`,
    })
    return id !== null && workingById.has(id) ? [id] : []
  })
  return found.length === 1 ? (found[0] ?? null) : null
}

// Without the language plugin's word, a member's `this` is its own side, and a class's own calls
// may come from a static block or field initializer of either kind.
function memberSeparators(
  caller: IRSymbol,
  binding: ThisBinding | null,
): readonly MemberSeparator[] {
  const [instance, onClass] = [memberSeparator("instance"), memberSeparator("static")]
  if (binding !== null) return [binding === "class" ? onClass : instance]
  if (caller.kind === "class") return [instance, onClass]
  const qualifiedName = symbolIdParts(caller.id)?.qualifiedName ?? ""
  return [
    qualifiedName.lastIndexOf(onClass) > qualifiedName.lastIndexOf(instance) ? onClass : instance,
  ]
}
