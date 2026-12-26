import type { CallCandidate, PassedReference, SymbolId } from "@aburi/types"
import {
  type CallSiteBinding,
  type DeclaredReceiverType,
  isCallSiteRef,
  isThisBinding,
  makeCallSiteKey,
  makeSymbolCallKey,
  type ReceiverCallEntry,
} from "../call-site"

export type ReadCall = Pick<
  CallCandidate,
  | "target"
  | "line"
  | "dynamicReceiver"
  | "thisBinding"
  | "receiverType"
  | "importedReceiver"
  | "unboundHead"
  | "localHead"
  | "receiverCall"
> &
  Pick<PassedReference, "wrapped">

/** What resolution is told of a Symbol's calls beside their targets, by the keys it asks with. */
export interface CallReadingEntries {
  dynamicCallSites: string[]
  thisBindings: CallSiteBinding[]
  declaredReceiverTypes: DeclaredReceiverType[]
  importedReceivers: string[]
  receiverCalls: ReceiverCallEntry[]
  unboundHeads: string[]
  localHeads: string[]
  wrappedReferences: string[]
}

/** Calls written alike on one line share a key, which says only what all of them do. */
export class CallReadings {
  readonly #symbolId: SymbolId
  readonly #file: string
  readonly #dynamicCallSites: string[] = []
  readonly #thisBindings: CallSiteBinding[] = []
  readonly #wrapped: string[] = []
  readonly #receiverTypes = new Agreed<string>()
  readonly #receiverCalls = new Agreed<string>()
  readonly #imported = new Agreed<true>()
  readonly #unbound = new Agreed<true>()
  readonly #local = new Agreed<true>()

  constructor(symbolId: SymbolId, file: string) {
    this.#symbolId = symbolId
    this.#file = file
  }

  add(call: ReadCall): void {
    const site = makeCallSiteKey(this.#file, call.line, call.target)
    if (call.dynamicReceiver === true) this.#dynamicCallSites.push(site)
    if (isThisBinding(call.thisBinding)) this.#thisBindings.push([site, call.thisBinding])
    const key = makeSymbolCallKey(this.#symbolId, call.line, call.target)
    if (call.wrapped === true) this.#wrapped.push(key)
    const { receiverType, receiverCall } = call
    const named = typeof receiverType === "string" && receiverType.length > 0
    this.#receiverTypes.add(key, named ? receiverType : null)
    this.#receiverCalls.add(
      key,
      isCallSiteRef(receiverCall)
        ? makeCallSiteKey(this.#file, receiverCall.line, receiverCall.target)
        : null,
    )
    this.#imported.add(key, call.importedReceiver === true || null)
    this.#unbound.add(key, call.unboundHead === true || null)
    this.#local.add(key, call.localHead === true || null)
  }

  entries(): CallReadingEntries {
    return {
      dynamicCallSites: this.#dynamicCallSites,
      thisBindings: this.#thisBindings,
      declaredReceiverTypes: this.#receiverTypes.entries(),
      importedReceivers: this.#imported.keys(),
      receiverCalls: this.#receiverCalls.entries(),
      unboundHeads: this.#unbound.keys(),
      localHeads: this.#local.keys(),
      wrappedReferences: this.#wrapped,
    }
  }
}

/** By key, the value everything added under it has, `null` where two differ or one has none. */
class Agreed<T extends string | true> {
  readonly #byKey = new Map<string, T | null>()

  add(key: string, value: T | null): void {
    const known = this.#byKey.get(key)
    this.#byKey.set(key, known === undefined || known === value ? value : null)
  }

  entries(): (readonly [key: string, value: T])[] {
    return [...this.#byKey].flatMap(([key, value]) => (value === null ? [] : [[key, value]]))
  }

  keys(): string[] {
    return this.entries().map(([key]) => key)
  }
}
