import type { Symbol as IRSymbol } from "@aburi/types"
import { endpointWords, inlineCode } from "../format"
import { type ElementLine, line } from "./diff-block"
import { boldLabelled, type ImpactRow, type NameStyle } from "./impact"

const SHOWN_ROUTES = 3

/** The endpoints a Symbol serves, which a registration's name holds only as a slug. */
export function routeRows(symbol: IRSymbol, name: NameStyle = inlineCode): ImpactRow[] {
  const routes = (symbol.routes ?? []).map((route) => endpointWords(route, name))
  if (routes.length === 0) return []
  const rest = routes.length - SHOWN_ROUTES
  const shown = routes.slice(0, SHOWN_ROUTES).join(", ")
  return [
    {
      label: routes.length === 1 ? "Route" : "Routes",
      text: rest > 0 ? `${shown} and ${rest} more` : shown,
    },
  ]
}

export function routeLines(symbol: IRSymbol): string[] {
  return routeRows(symbol).map(boldLabelled)
}

/**
 * The routes one side of a pair serves and the other does not. A base that serves none may be one
 * whose IR is older than routes, which the diff cannot tell, and the entry names the head's anyway.
 * Nor is a route missing from a side whose scan placed an endpoint nowhere one that side lacks.
 */
export function routeDeltaLines(before: IRSymbol, after: IRSymbol): ElementLine[] {
  const was = (before.routes ?? []).map((route) => endpointWords(route))
  const now = (after.routes ?? []).map((route) => endpointWords(route))
  if (was.length === 0) return []
  const lost = after.unplacedRoutes === true ? [] : was.filter((route) => !now.includes(route))
  const gained = before.unplacedRoutes === true ? [] : now.filter((route) => !was.includes(route))
  return [
    ...lost.map((route) => line("-", "route", route)),
    ...gained.map((route) => line("+", "route", route)),
  ]
}
