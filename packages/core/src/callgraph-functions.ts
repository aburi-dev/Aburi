import {
  ACCESSOR_DERIVED_BY,
  CALL_ARGUMENT_FUNCTION_DERIVED_BY,
  type Symbol as IRSymbol,
  type SymbolId,
  type SymbolKind,
} from "@aburi/types"
import { makeSymbolCallKey, type ReturnSources } from "./call-site"
import type { CallResolver } from "./callgraph-outcomes"
import { type ResolutionHit, type ResolutionRun, resolveReference } from "./callgraph-scopes"
import { declaresKind } from "./declared-kinds"
import { type Descent, descend, resultOf } from "./descent"

export interface FunctionNamesInput {
  readonly run: ResolutionRun
  readonly resolver: CallResolver
  readonly returnSources: ReturnSources
  /** By `makeSymbolCallKey`: each reference passed to a call whose result, a function, runs it. */
  readonly wrappedReferences: ReadonlySet<string>
}

const FUNCTIONS: ReadonlySet<SymbolKind> = new Set(["function", "method"])
const VARIABLES: ReadonlySet<SymbolKind> = new Set(["const", "variable"])

/** Tells the names that hold a function from those that hold any other value. */
export class FunctionNames {
  readonly #input: FunctionNamesInput
  readonly #known = new Map<SymbolId, boolean>()

  constructor(input: FunctionNamesInput) {
    this.#input = input
  }

  isNamedBy(hit: ResolutionHit | null): boolean {
    return descend(this.#isNamedBy(hit))
  }

  // A name passed may hold any value, so a namesake found by its spelling alone says nothing of it.
  *#isNamedBy(hit: ResolutionHit | null): Descent<boolean> {
    if (hit === null || hit.bySpelling === true) return false
    const known = this.#known.get(hit.id)
    if (known !== undefined) return known
    const named = this.#input.run.table.allById.get(hit.id)
    // A variable that comes round to itself holds no function to end at.
    this.#known.set(hit.id, false)
    const holds = named !== undefined && (yield* resultOf(this.#holdsFunction(named)))
    this.#known.set(hit.id, holds)
    return holds
  }

  *#holdsFunction(named: IRSymbol): Descent<boolean> {
    // Reading an accessor runs it and gives what it gives back.
    if (named.derivedBy.includes(ACCESSOR_DERIVED_BY)) return false
    if (declaresKind(named, FUNCTIONS)) return true
    if (!VARIABLES.has(named.kind)) return false
    if (named.derivedBy.includes(CALL_ARGUMENT_FUNCTION_DERIVED_BY)) return true
    const { run, resolver, returnSources, wrappedReferences } = this.#input
    const source = returnSources.get(named.id)
    if (source !== undefined && "reference" in source) {
      return yield* resultOf(this.#isNamedBy(resolveReference(run, named, source.reference)))
    }
    for (const call of named.calls) {
      if (call.passed !== true) continue
      if (!wrappedReferences.has(makeSymbolCallKey(named.id, call.line, call.target))) continue
      if (yield* resultOf(this.#isNamedBy(resolver.outcomeOf(named, call).hit))) return true
    }
    return false
  }
}
