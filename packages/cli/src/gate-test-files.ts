import type { DiffResult, IR, Symbol as IRSymbol, SymbolChange } from "@aburi/types"

/** What a gate reads: the diff, and the documents it compares. */
interface Gated {
  readonly diff: DiffResult
  readonly documents: { readonly base: IR; readonly head: IR }
}

/** The diff and its documents with the Symbols of the files `isTestFile` takes marked as tests'. */
export function markedBy(
  isTestFile: (file: string) => boolean,
  { diff, documents: { base, head } }: Gated,
): Gated {
  const marked = (symbol: IRSymbol): IRSymbol => {
    const { inTestFile, ...others } = symbol
    const isTest = isTestFile(symbol.source.file)
    if (isTest === (inTestFile === true)) return symbol
    return isTest ? { ...others, inTestFile: true } : others
  }
  const change = (entry: SymbolChange): SymbolChange =>
    "before" in entry
      ? { ...entry, before: marked(entry.before), after: marked(entry.after) }
      : { ...entry, symbol: marked(entry.symbol) }
  return {
    diff: { ...diff, symbols: diff.symbols.map(change) },
    documents: {
      base: { ...base, symbols: base.symbols.map(marked) },
      head: { ...head, symbols: head.symbols.map(marked) },
    },
  }
}
