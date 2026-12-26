import { type Symbol as IRSymbol, isReachableByName, type SymbolId } from "@aburi/types"
import { isHandler } from "./entry-labels"
import type { CallGraph } from "./impact"
import type { IsInternal } from "./partition"

/**
 * The one language whose visibilities say that a file keeps a Symbol to itself. In the others an
 * `internal`, `package` or `private` Symbol can still be named from another file, of its package,
 * its crate or its child modules.
 */
const TYPESCRIPT = "ts"

/**
 * Whether only a Symbol's own module can name it, on both sides, so that a change to its API is one
 * that module has to follow. A framework calls a handler whatever its module exports.
 */
export function internalEntries(head: CallGraph | undefined): IsInternal {
  if (head === undefined) return () => false
  const visibilities = new Map(head.symbols.map((symbol) => [symbol.id, symbol.visibility]))
  const visibilityOf = (id: SymbolId) => visibilities.get(id)
  const exporting = new Set(
    head.symbols
      .filter((symbol) => isReachableByName(symbol, visibilityOf))
      .map((symbol) => symbol.source.file),
  )
  return ({ before, after }) => {
    // A module the scan reads no export of says nothing about what it leaves unexported.
    const marksExports = exporting.has(after.source.file)
    const isKept = (symbol: IRSymbol): boolean =>
      symbol.language === TYPESCRIPT &&
      (symbol.visibility === "private" || (symbol.visibility === "internal" && marksExports)) &&
      !isHandler(symbol)
    return isKept(before) && isKept(after)
  }
}
