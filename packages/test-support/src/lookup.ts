import type { Component, IR, Symbol as IRSymbol, SymbolKind } from "@aburi/types"

/** The Symbol with exactly this id, or a failure that lists what the scan produced. */
export function symbolById(result: { readonly ir: IR }, id: string): IRSymbol {
  const found = result.ir.symbols.find((symbol) => symbol.id === id)
  if (found === undefined) {
    throw new Error(`no Symbol ${id}; have ${result.ir.symbols.map((s) => s.id).join(", ")}`)
  }
  return found
}

/** Each Symbol's call targets as `calls[]` holds them, keyed by its id past the file (`Orders.place`). */
export function callTargetsOf(
  result: { readonly ir: IR },
  ids: readonly string[],
): Record<string, string[]> {
  return Object.fromEntries(
    ids.map((id) => [
      id.slice(id.indexOf("#") + 1),
      symbolById(result, id).calls.map((call) => call.target),
    ]),
  )
}

/**
 * `symbol.derivedBy` from its first entry that starts with `prefix` on: the scan writes a framework
 * plugin's entries after the language plugin's, and one it split on `;` loses the prefix.
 */
export function frameworkEntries(symbol: IRSymbol, prefix: string): string[] {
  const own = symbol.derivedBy.findIndex((entry) => entry.startsWith(prefix))
  return own < 0 ? [] : symbol.derivedBy.slice(own)
}

/** `"<extKind> <confidence> <entries>"`: a classified Symbol, its entries `frameworkEntries` reads. */
export function frameworkClassification(symbol: IRSymbol, prefix: string): string {
  return [symbol.extKind, symbol.confidence, ...frameworkEntries(symbol, prefix)].join(" ")
}

/** `"<name> <frameworkClassification>"` for each classified Symbol `file` declares, sorted. */
export function classifiedIn(ir: IR, file: string, prefix: string, kind?: SymbolKind): string[] {
  return ir.symbols
    .filter((symbol) => symbol.source.file === file && symbol.extKind !== null)
    .filter((symbol) => kind === undefined || symbol.kind === kind)
    .map((symbol) => `${symbol.name} ${frameworkClassification(symbol, prefix)}`)
    .sort()
}

/** `"<method> <path> <name>"` for each route a Symbol serves, sorted by the path. */
export function routesServed(ir: IR): string[] {
  return ir.symbols
    .flatMap(({ name, routes = [] }) => routes.map((route) => ({ name, ...route })))
    .toSorted((one, other) => compare(one.path, other.path) || compare(one.method, other.method))
    .map(({ method, path, name }) => `${method} ${path} ${name}`)
}

const compare = (one: string, other: string): number => (one < other ? -1 : one > other ? 1 : 0)

/** The Symbol with exactly this qualified name, or a failure that lists what the scan produced. */
export function symbolNamed(result: { readonly ir: IR }, name: string): IRSymbol {
  const found = result.ir.symbols.find((symbol) => symbol.name === name)
  if (found === undefined) {
    throw new Error(
      `no Symbol named "${name}"; have ${result.ir.symbols.map((s) => s.name).join(", ")}`,
    )
  }
  return found
}

/** `"<id> <roots> <languages> <frameworks>"`, each list joined by commas, for a table of Components. */
export function componentLine({ id, roots, languages, frameworks = [] }: Component): string {
  return `${id} ${roots.join()} ${languages.join()} ${frameworks.join()}`.trimEnd()
}

/** Each resolved call of a scan, as `caller -> callee` by Symbol id. */
export function callEdges(ir: IR): string[] {
  return ir.symbols
    .flatMap((symbol) =>
      symbol.calls.flatMap((call) =>
        call.resolved === null ? [] : [`${symbol.id} -> ${call.resolved}`],
      ),
    )
    .sort()
}
