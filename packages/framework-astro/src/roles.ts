export const ASTRO_ROLES = [
  "endpoint",
  "static-paths",
  "page-option",
  "middleware",
  "middleware-definition",
  "actions",
  "action",
] as const

export type AstroRole = (typeof ASTRO_ROLES)[number]

/** The export that answers every method an endpoint names no export for. */
export const EVERY_METHOD = "ALL"

/** The request methods an endpoint answers by export name. */
const METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
  "QUERY",
  EVERY_METHOD,
])

/** What Astro does with the export `name` of a module under `src/pages`. */
export function endpointExportRole(name: string): AstroRole | null {
  if (METHODS.has(name)) return "endpoint"
  if (name === "getStaticPaths") return "static-paths"
  return name === "prerender" ? "page-option" : null
}

/** The roles whose export is a value Astro reads rather than a function it calls. */
export const VALUE_ROLES: ReadonlySet<AstroRole> = new Set<AstroRole>(["page-option", "actions"])
