import type { Symbol as IRSymbol } from "@aburi/types"
import { entriesOf } from "./entries"

const CALLEE = /^[\w$]+/

/**
 * The head's Symbol with each function it names as middleware called what the base calls it, so that
 * a guard the change renamed is the guard it was. `baseOf` is a head Symbol's pair.
 */
export function withBaseNames(
  symbol: IRSymbol,
  baseOf: (head: IRSymbol["id"]) => IRSymbol | undefined,
): IRSymbol {
  if (symbol.middleware === undefined) return symbol
  const renamed = new Map<string, string>()
  for (const { target, resolved } of symbol.calls) {
    const base = resolved === null ? undefined : baseOf(resolved)
    // Under an alias the module that imports it names it as it likes.
    if (base !== undefined && resolved?.endsWith(`#${target}`) && base.name !== target) {
      renamed.set(target, base.name)
    }
  }
  if (renamed.size === 0) return symbol
  const nameOf = (name: string) => name.replace(CALLEE, (callee) => renamed.get(callee) ?? callee)
  return {
    ...symbol,
    calls: symbol.calls.map((call) => ({ ...call, target: nameOf(call.target) })),
    middleware: entriesOf(symbol).map(({ written, name }) =>
      name === null ? written : `${written.slice(0, -name.length)}${nameOf(name)}`,
    ),
  }
}
