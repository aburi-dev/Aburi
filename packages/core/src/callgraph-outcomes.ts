import type { Call, Symbol as IRSymbol, ReceiverReading, SymbolId } from "@aburi/types"
import {
  type DeclaredReceiverTypes,
  makeCallSiteKey,
  makeSymbolCallKey,
  type ReceiverCalls,
  type ReturnSource,
  type ReturnSources,
  receiverHead,
  type ThisBindingSites,
  thisBindingOfSite,
} from "./call-site"
import {
  boundType,
  boundTypeWhere,
  classNamedByReceiver,
  collectParameterNames,
  importedValueTypeOf,
  importsReadBy,
  newTrace,
  type ResolutionHit,
  type ResolutionRun,
  type ResolutionTrace,
  type ResolveTargetContext,
  resolveReference,
  resolveTarget,
  resolveThroughDeclaredType,
  resolveThroughImportedValue,
  resolveThroughInjection,
  resolveThroughValueOf,
  splitTargetSegments,
} from "./callgraph-scopes"
import { type Descent, descend, resultOf } from "./descent"
import type { ReceiverHint } from "./lsp/enrich"
import type { LspConsumerRejection } from "./lsp/stats"

export type LspHintOutcome =
  | { outcome: "hit"; hit: ResolutionHit }
  | { outcome: "absent" }
  | { outcome: "rejected"; reason: LspConsumerRejection }

export interface CallOutcome {
  readonly hit: ResolutionHit | null
  readonly trace: ResolutionTrace
  /** The language server's hint, where the resolver read one. */
  readonly hinted: LspHintOutcome | null
}

export interface CallResolverInput {
  readonly run: ResolutionRun
  readonly symbols: readonly IRSymbol[]
  readonly receiverHints: ReadonlyMap<string, ReceiverHint>
  readonly declaredReceiverTypes: DeclaredReceiverTypes
  readonly importedReceivers: ReadonlySet<string>
  readonly localHeads: ReadonlySet<string>
  readonly receiverCalls: ReceiverCalls
  readonly returnSources: ReturnSources
  readonly thisBindings: ThisBindingSites
}

/** A member of a value a Symbol holds, named without a call of it. */
export interface HeldMemberReference extends Readonly<ReceiverReading> {
  readonly name: string
}

interface WrittenCall {
  readonly symbol: IRSymbol
  readonly call: Call
}

/**
 * Resolves a call once, whichever asks first: the call graph walking its Symbols, or a call whose
 * receiver is what that call gave back. A chain of calls leads from each to the one before it.
 */
export class CallResolver {
  readonly #input: CallResolverInput
  readonly #outcomes = new Map<string, CallOutcome>()
  readonly #pending = new Set<string>()
  readonly #parameterNames = new Map<SymbolId, ReadonlySet<string>>()
  readonly #receiverTypes = new Map<string, IRSymbol | null>()
  readonly #returnedTypes = new Map<SymbolId, IRSymbol | null>()
  #sites: ReadonlyMap<string, WrittenCall | null> | null = null

  constructor(input: CallResolverInput) {
    this.#input = input
  }

  outcomeOf(symbol: IRSymbol, call: Call): CallOutcome {
    return descend(this.#outcomeOf(symbol, call))
  }

  *#outcomeOf(symbol: IRSymbol, call: Call): Descent<CallOutcome> {
    const key = makeSymbolCallKey(symbol.id, call.line, call.target)
    const known = this.#outcomes.get(key)
    if (known !== undefined) return known
    // A receiver that comes round to the call itself has no type to end at.
    if (this.#pending.has(key)) return { hit: null, trace: newTrace(), hinted: null }
    this.#pending.add(key)
    const outcome = yield* resultOf(this.#resolve(symbol, call, key))
    this.#pending.delete(key)
    this.#outcomes.set(key, outcome)
    return outcome
  }

  *#resolve(symbol: IRSymbol, call: Call, key: string): Descent<CallOutcome> {
    const { run } = this.#input
    const trace = newTrace()
    const ctx = this.#contextOfCall(symbol, call)
    const site = makeCallSiteKey(symbol.source.file, call.line, call.target)
    // A type the source declares, a receiver's, `super`'s, an imported variable's or a call's
    // result's, is the untyped tier's, so a language server only lifts what it leaves. For
    // `this.<method>` the server reads the class `this` is, inherited members included, so the
    // class's own member answers only what its hint leaves.
    const throughThis = isThisMember(call.target)
    const named = resolveTarget(ctx, trace)
    const hit =
      named !== null || throughThis
        ? named
        : yield* resultOf(this.#resolveThroughReceiver(ctx, key, site, trace))
    if (hit !== null) return { hit, trace, hinted: null }
    const hinted = resolveViaLspHint(
      call.target,
      this.#input.receiverHints.get(site),
      run.table.keptSymbolIds,
    )
    if (hinted.outcome === "hit") return { hit: hinted.hit, trace, hinted }
    const typed = throughThis
      ? yield* resultOf(this.#resolveThroughReceiver(ctx, key, site, trace))
      : null
    return { hit: typed, trace, hinted }
  }

  *#resolveThroughReceiver(
    ctx: ResolveTargetContext,
    key: string,
    site: string,
    trace: ResolutionTrace,
  ): Descent<ResolutionHit | null> {
    const { declaredReceiverTypes, importedReceivers, receiverCalls, thisBindings } = this.#input
    // What a framework's container constructs for a member says more than the type it is
    // declared with, which several classes may implement.
    const injected =
      thisBindingOfSite(thisBindings, site) === "instance" ? resolveThroughInjection(ctx) : null
    if (injected !== null) return injected
    const type = declaredReceiverTypes.get(key)
    if (type !== undefined) return resolveThroughDeclaredType(ctx, type, trace)
    if (importedReceivers.has(key)) return resolveThroughImportedValue(ctx, trace)
    const receiverSite = receiverCalls.get(key)
    if (receiverSite === undefined) return null
    return yield* resultOf(this.#throughCall(ctx, receiverSite, trace))
  }

  *#throughCall(
    ctx: ResolveTargetContext,
    site: string,
    trace: ResolutionTrace,
  ): Descent<ResolutionHit | null> {
    return resolveThroughValueOf(ctx, yield* resultOf(this.#typeReturnedAt(site)), trace)
  }

  /** What a call of the member would reach through the value it is read off. */
  heldMember(
    symbol: IRSymbol,
    { name, receiverType, receiverCall }: HeldMemberReference,
  ): ResolutionHit | null {
    const ctx = this.#contextOf(symbol, name, true)
    if (receiverType !== undefined) return resolveThroughDeclaredType(ctx, receiverType, newTrace())
    if (receiverCall === undefined) return null
    const site = makeCallSiteKey(symbol.source.file, receiverCall.line, receiverCall.target)
    return descend(this.#throughCall(ctx, site, newTrace()))
  }

  #contextOfCall(symbol: IRSymbol, call: Call): ResolveTargetContext {
    const key = makeSymbolCallKey(symbol.id, call.line, call.target)
    return this.#contextOf(symbol, call.target, this.#input.localHeads.has(key))
  }

  #contextOf(symbol: IRSymbol, target: string, localHead: boolean): ResolveTargetContext {
    const { run } = this.#input
    return {
      run,
      caller: symbol,
      target,
      imports: importsReadBy(run, symbol),
      parameterNames: this.#parametersOf(symbol),
      localHead,
    }
  }

  // The class, interface or type alias of the value the receiver holds, where the source says: a
  // type it is declared with, an imported variable's, or what the call it is the result of gives back.
  *#receiverTypeOf(symbol: IRSymbol, call: Call): Descent<IRSymbol | null> {
    const key = makeSymbolCallKey(symbol.id, call.line, call.target)
    const known = this.#receiverTypes.get(key)
    if (known !== undefined) return known
    // Calls resolved before the resolver ran can name each other as receivers with nothing between.
    this.#receiverTypes.set(key, null)
    const { declaredReceiverTypes, importedReceivers, receiverCalls } = this.#input
    const ctx = this.#contextOfCall(symbol, call)
    const type = declaredReceiverTypes.get(key)
    const site = receiverCalls.get(key)
    let receiverType: IRSymbol | null = null
    if (type !== undefined) receiverType = isThroughSuper(call.target) ? null : boundType(ctx, type)
    else if (importedReceivers.has(key))
      receiverType = importedValueTypeOf(ctx) ?? classNamedByReceiver(ctx)
    else if (site !== undefined) receiverType = yield* resultOf(this.#typeReturnedAt(site))
    else receiverType = classNamedByReceiver(ctx)
    this.#receiverTypes.set(key, receiverType)
    return receiverType
  }

  #parametersOf(symbol: IRSymbol): ReadonlySet<string> {
    const known = this.#parameterNames.get(symbol.id)
    if (known !== undefined) return known
    const names = collectParameterNames(symbol)
    this.#parameterNames.set(symbol.id, names)
    return names
  }

  // A method that gives back `this` gives back its receiver, whose type the call was made through.
  *#typeReturnedAt(site: string): Descent<IRSymbol | null> {
    const written = this.#sitesByKey().get(site)
    if (written == null) return null
    const { symbol, call } = written
    const callee = yield* resultOf(this.#calleeOf(symbol, call))
    if (callee === null) return null
    const source = this.#input.returnSources.get(callee)
    return yield* resultOf(
      source !== undefined && "self" in source
        ? this.#receiverTypeOf(symbol, call)
        : this.#typeReturnedBy(callee),
    )
  }

  // A low-confidence callee is a namesake by spelling, whose return says nothing of the call's.
  *#calleeOf(symbol: IRSymbol, call: Call): Descent<SymbolId | null> {
    if (call.resolved !== null) return call.resolved
    const { hit } = yield* resultOf(this.#outcomeOf(symbol, call))
    return hit === null || hit.confidence === "low" ? null : hit.id
  }

  // Each function names one source, so a chain that comes round again has no type to end at.
  *#typeReturnedBy(id: SymbolId): Descent<IRSymbol | null> {
    const known = this.#returnedTypes.get(id)
    if (known !== undefined) return known
    this.#returnedTypes.set(id, null)
    const callee = this.#input.run.table.allById.get(id)
    const source = this.#input.returnSources.get(id)
    const returned =
      callee === undefined || source === undefined
        ? null
        : yield* resultOf(this.#typeOfSource(callee, source))
    this.#returnedTypes.set(id, returned)
    return returned
  }

  // Reached by name rather than through a call, a method that gives back `this` has no receiver.
  *#typeOfSource(callee: IRSymbol, source: ReturnSource): Descent<IRSymbol | null> {
    const { run } = this.#input
    if ("type" in source) return boundTypeWhere(run, callee, source.type)
    if ("callSite" in source) return yield* resultOf(this.#typeReturnedAt(source.callSite))
    if ("self" in source) return null
    const hit = resolveReference(run, callee, source.reference)
    if (hit === null || hit.confidence === "low") return null
    return yield* resultOf(this.#typeReturnedBy(hit.id))
  }

  // Two calls written alike on one line cannot be told apart, so neither is a receiver's. A name
  // passed gives nothing back.
  #sitesByKey(): ReadonlyMap<string, WrittenCall | null> {
    if (this.#sites !== null) return this.#sites
    const sites = new Map<string, WrittenCall | null>()
    for (const symbol of this.#input.symbols) {
      for (const call of symbol.calls) {
        if (call.passed === true) continue
        const site = makeCallSiteKey(symbol.source.file, call.line, call.target)
        sites.set(site, sites.has(site) ? null : { symbol, call })
      }
    }
    this.#sites = sites
    return sites
  }
}

function isThroughSuper(target: string): boolean {
  return splitTargetSegments(target)[0] === "super"
}

function isThisMember(target: string): boolean {
  const segments = splitTargetSegments(target)
  return segments.length === 2 && segments[0] === "this"
}

function resolveViaLspHint(
  target: string,
  hint: ReceiverHint | undefined,
  keptSymbolIds: ReadonlySet<SymbolId>,
): LspHintOutcome {
  if (hint === undefined) return { outcome: "absent" }
  if (receiverHead(target) !== hint.kind) return { outcome: "rejected", reason: "kindMismatch" }
  if (!keptSymbolIds.has(hint.targetSymbolId)) {
    return { outcome: "rejected", reason: "targetDropped" }
  }
  return { outcome: "hit", hit: { id: hint.targetSymbolId, confidence: "high" } }
}
