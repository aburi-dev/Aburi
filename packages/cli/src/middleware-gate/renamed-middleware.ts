import type { Symbol as IRSymbol } from "@aburi/types"
import { entriesOf } from "./entries"

/** What a name calls: `crate::auth` in `crate::auth(role)`, `guard.unless` in `guard.unless(open)`. */
const CALLEE = /^[\w$]+(?:(?:\.|::)[\w$]+)*/
const LAST_SEGMENT = /[\w$]+$/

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
    const [name = target] = LAST_SEGMENT.exec(target) ?? []
    // Under an alias the module that imports it names it as it likes.
    if (base !== undefined && resolved?.endsWith(`#${name}`) && base.name !== name) {
      renamed.set(target, base.name)
    }
  }
  if (renamed.size === 0) return symbol
  const nameOf = (name: string) => {
    let callee = CALLEE.exec(name)?.[0] ?? ""
    while (callee !== "") {
      const base = renamed.get(callee.replaceAll("::", "."))
      if (base !== undefined) {
        return `${callee.replace(LAST_SEGMENT, base)}${name.slice(callee.length)}`
      }
      callee = callee.replace(/(?:\.|::|^)[\w$]+$/, "")
    }
    return name
  }
  return {
    ...symbol,
    calls: symbol.calls.map((call) => ({ ...call, target: nameOf(call.target) })),
    middleware: entriesOf(symbol).map(({ written, name }) =>
      name === null ? written : `${written.slice(0, -name.length)}${nameOf(name)}`,
    ),
  }
}
