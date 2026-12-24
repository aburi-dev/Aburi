import type { Symbol as IRSymbol, SymbolId, Visibility } from "./generated/ir"

/**
 * The api fingerprint, the diff's name matchers and the report's name-row check all read a Symbol's
 * short name here, so none of them can disagree on it.
 */
export function lastSegment(name: string): string {
  // Scanned forward, so a name holding `:::` keeps the reading `split("::")` gives it, without the
  // arrays a split allocates on a path the matchers take for every candidate pair.
  let last = -2
  for (let at = name.indexOf("::"); at !== -1; at = name.indexOf("::", at + 2)) last = at
  const tail = name.slice(last + 2)
  return tail.slice(tail.lastIndexOf(".") + 1)
}

const SEPARATOR = /\.|::/g

/** The ids of the Symbols a member's qualified name nests it in, the outermost first. */
function enclosingIds(id: SymbolId): SymbolId[] {
  // A file path holds no `#`, so the first one ends it.
  const file = id.slice(0, id.indexOf("#") + 1)
  const qualifiedName = id.slice(file.length)
  return [...qualifiedName.matchAll(SEPARATOR)].map(
    (separator) => `${file}${qualifiedName.slice(0, separator.index)}` as SymbolId,
  )
}

/**
 * The class a constructor builds: `new Invoice()` resolves to the class, so who calls a constructor
 * is read off its class. Null for any other Symbol.
 */
export function constructedClass(symbol: Pick<IRSymbol, "id" | "kind">): SymbolId | null {
  return symbol.kind === "constructor" ? (enclosingIds(symbol.id).at(-1) ?? null) : null
}

/** The constructors among `symbols`, by the class each builds. */
export function constructorsOf(
  symbols: readonly Pick<IRSymbol, "id" | "kind">[],
): ReadonlyMap<SymbolId, SymbolId> {
  return new Map(
    symbols.flatMap((symbol) => {
      const built = constructedClass(symbol)
      return built === null ? [] : [[built, symbol.id] as const]
    }),
  )
}

/**
 * Whether code outside a Symbol's module can reach it by name: it is `public`, and so is every
 * Symbol it is a member of, the class or object, whose visibility `visibilityOf` answers by id.
 */
export function isReachableByName(
  symbol: Pick<IRSymbol, "id" | "visibility">,
  visibilityOf: (id: SymbolId) => Visibility | undefined,
): boolean {
  if (symbol.visibility !== "public") return false
  return enclosingIds(symbol.id).every((id) => (visibilityOf(id) ?? "public") === "public")
}
