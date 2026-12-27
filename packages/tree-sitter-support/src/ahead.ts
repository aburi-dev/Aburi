import type {
  Confidence,
  ExtKind,
  FrameworkCall,
  RouteDeclaration,
  SymbolClassification,
} from "@aburi/types"
import { spelledPath } from "./route-paths"

/** What a framework runs ahead of a handler: each by name, and those a call of the name reaches. */
export interface Ahead {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

export const NOTHING_AHEAD: Ahead = { names: [], calls: [] }

export function joinAhead(each: readonly Ahead[]): Ahead {
  return { names: each.flatMap(({ names }) => names), calls: each.flatMap(({ calls }) => calls) }
}

/** Each name behind what it runs ahead of, `"use /api" auth`, as `middleware` tells several apart. */
export function headed({ names, calls }: Ahead, of: string): Ahead {
  return { names: names.map((name) => `${JSON.stringify(of)} ${name}`), calls }
}

/** What runs ahead of everything an app or a router serves under a path. */
export function aheadUnder(ahead: Ahead, path: string | null): Ahead {
  return headed(ahead, `use ${spelledPath(path)}`)
}

const ANY_METHOD = "*"

/**
 * What runs ahead of one route of several, behind each method and the path it answers; a route
 * nothing is ahead of is marked by those alone.
 */
export function aheadOfRoutes(
  ahead: Ahead,
  methods: readonly string[],
  path: string | null,
): Ahead {
  const headings = methods.map(
    (method) => `${method === ANY_METHOD ? "all" : method.toLowerCase()} ${spelledPath(path)}`,
  )
  return {
    names: headings.flatMap((heading) =>
      ahead.names.length === 0 ? [JSON.stringify(heading)] : headed(ahead, heading).names,
    ),
    calls: ahead.calls,
  }
}

export interface RoleClassification {
  /** `framework:gin:registrar`. */
  readonly extKind: string
  /** What the role was read from, each said once behind the `extKind` in `derivedBy`. */
  readonly evidence: readonly string[]
  readonly confidence: Confidence
  readonly ahead?: Ahead
  readonly routes?: readonly RouteDeclaration[]
}

/** The classification of a Symbol in the role a framework gives it. */
export function roleClassification({
  extKind,
  evidence,
  confidence,
  ahead = NOTHING_AHEAD,
  routes = [],
}: RoleClassification): SymbolClassification {
  const calls = calledOnce(ahead.calls)
  return {
    extKind: extKind as ExtKind,
    derivedBy: [...new Set(evidence)].map((shown) => `${extKind}:${shown}`).join(";"),
    confidence,
    ...(ahead.names.length === 0 ? {} : { middleware: ahead.names }),
    ...(calls.length === 0 ? {} : { calls }),
    ...(routes.length === 0 ? {} : { routes }),
  }
}

/** Each call once for where it is written, however many routes it runs ahead of. */
function calledOnce(calls: readonly FrameworkCall[]): FrameworkCall[] {
  const written = new Map(calls.map((call) => [`${call.line} ${call.target}`, call]))
  return [...written.values()]
}
