import { routePattern } from "@aburi/core"

const PARAMETER = "{}"

/** Where a `use` runs, each parameter of its path being any segment. */
export interface UsePath {
  readonly segments: readonly string[]
  /** Whether it runs for the paths under it too. */
  readonly under: boolean
}

export const EVERYWHERE: UsePath = { segments: [], under: true }

/** `exact` for a framework that mounts a path without a wildcard at that path alone. */
export function readUsePath(written: string, { exact }: { exact: boolean }): UsePath {
  const segments = segmentsOf(written)
  const isWild = segments.at(-1)?.startsWith("*") === true
  return {
    segments: (isWild ? segments.slice(0, -1) : segments).map((segment) =>
      segment.startsWith(":") ? PARAMETER : segment,
    ),
    under: isWild || !exact,
  }
}

/** Whether one path is run for wherever the other is. */
export function isAsWide(one: UsePath, other: UsePath): boolean {
  return (
    leads(one.segments, other.segments) &&
    (one.under || (!other.under && one.segments.length === other.segments.length))
  )
}

/**
 * Whether a `use` at `path` runs for a route. A route is held by the path it is served at, so the
 * path of a router's own `use`, written from its mount, may begin at any segment of it.
 */
export function runsFor(path: UsePath, route: string, { mounted }: { mounted: boolean }): boolean {
  const segments = segmentsOf(routePattern(route)).filter(
    (segment, at) => at > 0 || segment !== "*",
  )
  const starts = mounted ? segments.length - 1 : 0
  for (let start = 0; start <= Math.max(starts, 0); start++) {
    const rest = segments.slice(start)
    if (leads(path.segments, rest) && (path.under || path.segments.length === rest.length)) {
      return true
    }
  }
  return false
}

function leads(path: readonly string[], segments: readonly string[]): boolean {
  return (
    path.length <= segments.length &&
    path.every((segment, at) => segment === PARAMETER || segment === segments[at])
  )
}

function segmentsOf(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0)
}
