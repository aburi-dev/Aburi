import { type ComparedRoutes, endpointServers, headsByBaseId } from "@aburi/diff"
import {
  type Symbol as IRSymbol,
  isTestCode,
  logicChangedOnlyByRenames,
  type Route,
  type SymbolChange,
  type SymbolId,
} from "@aburi/types"
import type { MiddlewareEntry } from "./entries"
import { frameworkOf, type GuardedRoutes, guardedRoutes } from "./guarded-routes"
import { type Guard, guardNamed, type Registration } from "./registrations"
import { withBaseNames } from "./renamed-middleware"
import { isAsWide } from "./use-path"

/**
 * What each change takes from ahead of a route the head still serves, as its base Symbol writes it:
 * the middleware of a route, and a registration that ran ahead of others. A route gone with its
 * middleware lost none, and one that a registration of the head runs for, or that moved with it,
 * holds it still. Test code is asked of all the code, and the code under test of none of its tests.
 */
export function middlewareLossesOf(
  compared: ComparedRoutes,
): (change: SymbolChange) => readonly string[] {
  const read = new Map<boolean, (change: SymbolChange) => readonly string[]>()
  return (change) => {
    if (!("before" in change) && change.status !== "removed") return []
    const before = "before" in change ? change.before : change.symbol
    const withTests = isTestCode(before)
    let lossesOf = read.get(withTests)
    if (lossesOf === undefined) {
      lossesOf = lossesAmong(compared, (symbol) => withTests || !isTestCode(symbol))
      read.set(withTests, lossesOf)
    }
    return lossesOf(change)
  }
}

function lossesAmong(
  { base, head, changes }: ComparedRoutes,
  counts: (symbol: IRSymbol) => boolean,
): (change: SymbolChange) => readonly string[] {
  const pairs = [...headsByBaseId({ base, head, changes })]
  const baseIds = new Map(pairs.map(([id, after]) => [after.id, id]))
  const was = base.symbols.filter(counts)
  const bases = new Map(was.map((symbol) => [symbol.id, symbol]))
  const baseOf = (id: SymbolId) => {
    const paired = baseIds.get(id)
    return paired === undefined ? undefined : bases.get(paired)
  }
  const is = head.symbols.filter(counts).map((symbol) => withBaseNames(symbol, baseOf))
  const heads = new Map(is.map((symbol) => [symbol.id, symbol]))
  const afterOf = new Map(
    pairs.flatMap(([id, { id: now, dropped }]) => {
      const after = dropped ? undefined : heads.get(now)
      return after === undefined ? [] : [[id, after] as const]
    }),
  )
  const guarded: { readonly base: GuardedRoutes; readonly head: GuardedRoutes } = {
    base: guardedRoutes(was, () => "may run"),
    head: guardedRoutes(is, (registration) => (isAnew(registration) ? "take over" : "is mounted")),
  }
  const servers = { base: endpointServers(was, was), head: endpointServers(was, is) }

  /** Whether the base had no such registration where the head has this one. */
  function isAnew(registration: Registration): boolean {
    const before = baseOf(registration.symbol.id)
    return (
      before === undefined ||
      !guarded.base.registrationsOf(before).some((known) => isSameAt(known, registration))
    )
  }

  /** What `after` serves of a route its base served, under another path where it moved whole. */
  function counterpartOf(route: Route, before: IRSymbol, after: IRSymbol): Route | undefined {
    const [same] = servers.head.within(after, route)
    if (same !== undefined) return same
    const key = guarded.base.own(before).keyOf(route)
    const own = guarded.head.own(after)
    if (key === null && (after.routes ?? []).some((other) => own.keyOf(other) !== null)) {
      return undefined
    }
    const registered = key === null ? (after.routes ?? []) : own.routesAt(key)
    return registered.find((other) => servers.base.within(before, other).length === 0)
  }

  /** Whether fewer of the routes a base Symbol serves are behind the guard than `held` of them. */
  function isLostAhead(
    guard: Guard,
    before: IRSymbol,
    routes: readonly Route[],
    held: number,
  ): boolean {
    const after = afterOf.get(before.id)
    const kept: Route[] = []
    let holding = 0
    let gone = 0
    for (const route of routes) {
      const counterpart = after === undefined ? undefined : counterpartOf(route, before, after)
      if (counterpart !== undefined) {
        kept.push(counterpart)
        continue
      }
      const serving = servers.head.of(route)
      if (serving.length === 0) {
        gone++
        continue
      }
      const bare = (side: GuardedRoutes, all: typeof serving) =>
        all.filter(({ symbol, route: served }) => side.countHolding(guard, symbol, [served]) === 0)
      const [now, then] = [bare(guarded.head, serving), bare(guarded.base, servers.base.of(route))]
      if (now.length <= then.length) holding++
    }
    if (after !== undefined) holding += guarded.head.countHolding(guard, after, kept)
    return holding < held - gone
  }

  function isLostRegistration(registration: Registration, before: IRSymbol): boolean {
    const after = afterOf.get(before.id)
    const known = guarded.head.registering(registration)
    const isNarrowed = (other: Registration) =>
      guarded.base.isAppWide(registration) && !guarded.head.isAppWide(other)
    const besides = known.filter(
      (other) => other.host === registration.host || (other.symbol === after && !isNarrowed(other)),
    )
    if (besides.some((other) => runsWherever(other, registration))) return false
    if (after !== undefined && isEditedIn(after, registration, before)) return false
    const covered = guarded.base.coveredBy(registration)
    if (covered.length > 0) {
      return covered.some(({ symbol, routes }) =>
        isLostAhead(registration, symbol, routes, routes.length),
      )
    }
    if (registration.endpoint !== null) {
      const entry = guarded.base
        .own(before)
        .entries.find(({ written }) => written === registration.said)
      return after !== undefined && entry !== undefined && isLostEntry(entry, after)
    }
    const { component } = registration.symbol
    const moved = known.some(
      (other) =>
        isAnew(other) && other.symbol.component === component && runsWherever(other, registration),
    )
    return !moved && (after !== undefined || isLeft(registration))
  }

  /** Whether `after` still runs a function in the registration's place, another than one it moved from. */
  function isEditedIn(after: IRSymbol, registration: Registration, before: IRSymbol): boolean {
    if (registration.name !== null) return false
    return guarded.head
      .registrationsOf(after)
      .some(
        (other) =>
          other.name === null &&
          other.place === registration.place &&
          runsWherever(other, registration) &&
          !guarded.base
            .registering(other)
            .some(({ symbol, host }) => symbol !== before && host === registration.host),
      )
  }

  /** Whether the head still has what a registration that leads to no route it can name ran for. */
  function isLeft(registration: Registration): boolean {
    const framework = frameworkOf(registration.symbol)
    const isBeside = guarded.base.isAppWide(registration)
      ? ({ component }: IRSymbol) => component === registration.symbol.component
      : ({ source }: IRSymbol) => source.file === registration.symbol.source.file
    return is.some(
      (symbol) =>
        isBeside(symbol) &&
        framework !== null &&
        symbol.derivedBy.some((entry) => entry.startsWith(framework)),
    )
  }

  /** Whether an entry of routes the scan could not name is gone from the same place in the head. */
  function isLostEntry({ heading, key, name }: MiddlewareEntry, after: IRSymbol): boolean {
    const own = guarded.head.own(after)
    const beside = own.entries.filter((entry) => entry.key === key)
    const places = beside.length > 0 || key !== null ? beside : own.entries
    if (places.some((entry) => entry.name === name)) return false
    if (places.length > 0 || key === null) return true
    if (heading?.kind === "action") return after.derivedBy.includes(heading.derivedBy)
    if (heading?.kind === "unrecorded") return false
    return isTrpc(after)
      ? isUnmarked(after, key, name)
      : own.entries.every((entry) => entry.key === null)
  }

  /** Whether a tRPC router still serves `path`, which it does not mark where nothing runs ahead. */
  function isUnmarked(router: IRSymbol, path: string, name: string | null): boolean {
    const isServed =
      router.unplacedRoutes === true ||
      (router.routes ?? []).some((route) => route.path === path || route.path.endsWith(`.${path}`))
    if (!isServed) return false
    // The procedure may be written beside the router now, and named in it.
    const procedure = path.slice(path.lastIndexOf(".") + 1)
    return !is.some(
      (symbol) =>
        symbol.extKind === "framework:trpc:procedure" &&
        symbol.name === procedure &&
        guarded.head.own(symbol).entries.some((entry) => entry.name === name),
    )
  }

  function lossesOf(before: IRSymbol): readonly string[] {
    const after = afterOf.get(before.id)
    const registrations = guarded.base.registrationsOf(before)
    const lost = registrations
      .filter((registration) => isLostRegistration(registration, before))
      .map(({ said }) => said)
    const guards = guarded.base.guardsOf(before).filter(({ entry, name, routes, held }) => {
      if (routes.length > 0 && (after === undefined || after.unplacedRoutes !== true)) {
        return isLostAhead(guardNamed(name), before, routes, held)
      }
      return after !== undefined && isLostEntry(entry, after)
    })
    return [...lost, ...guards.map(({ entry }) => entry.written)]
  }

  return (change) => {
    if (change.status === "removed") {
      if ((change.duplicateOf ?? null) !== null) return []
    } else {
      if (!("before" in change) || change.before.dropped) return []
      if ("delta" in change && logicChangedOnlyByRenames(change.delta)) return []
    }
    const before = bases.get("before" in change ? change.before.id : change.symbol.id)
    return before === undefined ? [] : lossesOf(before)
  }
}

function isTrpc({ extKind }: IRSymbol): boolean {
  return extKind?.startsWith("framework:trpc:") === true
}

/** Whether one registration of a middleware runs wherever another of it did, on the same host. */
function runsWherever(one: Registration, other: Registration): boolean {
  if (one.path === null || other.path === null) {
    return one.path === other.path || (one.path?.under === true && one.path.segments.length === 0)
  }
  return isAsWide(one.path, other.path)
}

function isSameAt(one: Registration, other: Registration): boolean {
  return one.identity === other.identity && runsWherever(one, other) && runsWherever(other, one)
}
