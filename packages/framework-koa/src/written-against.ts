import { recordedFrameworks } from "@aburi/core"
import type { FrameworkClassifyContext } from "@aburi/types"
import { koaNamesOf } from "./library"
import { UNSAID_PATH } from "./paths"
import type { NameScope, Registration } from "./registrations"

const KOA = "koa"

/** What takes registrations by the names Koa's do, which only an import tells from them. */
const READ_ALIKE: ReadonlySet<string> = new Set(["express", "fastify", "hono", "vue", "nuxt"])

/**
 * Whether a value nothing in the file types may be read as Koa's by what is called on it: the file
 * imports one of Koa's packages, or imports none it could be another's of in a package that depends
 * on Koa and on no other.
 */
export function isWrittenAgainstKoa(ctx: FrameworkClassifyContext): boolean {
  const names = koaNamesOf(ctx)
  if (names.isImported) return true
  if ([...names.otherPackages].some((name) => READ_ALIKE.has(name))) return false
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  return recorded.includes(KOA) && !recorded.some((framework) => READ_ALIKE.has(framework))
}

/** Whether any of them is a route at a path a router serves, which a cache's `get` takes no such one of. */
export function registersRoute(registrations: readonly Registration[]): boolean {
  return registrations.some(
    ({ kind, paths }) =>
      kind === "route" &&
      paths.some((path) => path?.startsWith("/") || path?.startsWith(UNSAID_PATH)),
  )
}

const NAMES_WHAT_SERVES = /app|koa|router|server/i

/**
 * Whether a name of a module written against Koa is an app or a router: one the module makes, or,
 * where it says nothing of the name, one that is given routes, or anything where it is named as one.
 */
export function isServed(
  name: string,
  registrations: readonly Registration[],
  module: NameScope,
): boolean {
  const held = module.heldBy(name)
  if (held !== null) return held === "app" || held === "router"
  if (module.names.fromOtherPackages.has(name)) return false
  return NAMES_WHAT_SERVES.test(name) || registersRoute(registrations)
}
