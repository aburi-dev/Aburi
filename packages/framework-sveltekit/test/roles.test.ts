import { describe, expect, it } from "vitest"
import type { HooksModule, RouteModule } from "../src/index"
import { hooksExportRole, routeExportRole } from "../src/roles"

describe("routeExportRole — what SvelteKit does with a route module's export", () => {
  it.each<[RouteModule, string, string | null]>([
    ...["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD", "QUERY", "fallback"].map(
      (name): [RouteModule, string, string] => ["server", name, "endpoint"],
    ),
    ["server", "load", null],
    ["page", "GET", null],
    ["page", "load", "page-load"],
    ["layout", "load", "layout-load"],
    ["page-server", "load", "page-server-load"],
    ["layout-server", "load", "layout-server-load"],
    ["page-server", "actions", "actions"],
    ["page", "actions", null],
    ["layout-server", "actions", null],
    ["page", "entries", "entries"],
    ["page-server", "entries", "entries"],
    ["server", "entries", "entries"],
    ["layout", "entries", null],
    ["layout-server", "entries", null],
    ...["prerender", "ssr", "csr", "trailingSlash", "config"].flatMap((name) =>
      (["page", "page-server", "layout", "layout-server"] as const).map(
        (module): [RouteModule, string, string] => [module, name, "page-option"],
      ),
    ),
    ["server", "prerender", "page-option"],
    ["server", "trailingSlash", "page-option"],
    ["server", "config", "page-option"],
    ["server", "ssr", null],
    ["server", "csr", null],
    ["page", "helper", null],
  ])("%s exports %s: %s", (module, name, role) => {
    expect(routeExportRole(module, name)).toBe(role)
  })
})

describe("hooksExportRole — what SvelteKit does with a hooks module's export", () => {
  it.each<[HooksModule, string, string | null]>([
    ["server-hooks", "handle", "handle"],
    ["server-hooks", "handleFetch", "handle-fetch"],
    ["server-hooks", "handleError", "handle-error"],
    ["server-hooks", "handleValidationError", "handle-error"],
    ["server-hooks", "init", "init"],
    ["server-hooks", "reroute", null],
    ["client-hooks", "handleError", "handle-error"],
    ["client-hooks", "init", "init"],
    ["client-hooks", "handle", null],
    ["client-hooks", "handleFetch", null],
    ["universal-hooks", "reroute", "reroute"],
    ["universal-hooks", "transport", "transport"],
    ["universal-hooks", "handle", null],
  ])("%s exports %s: %s", (module, name, role) => {
    expect(hooksExportRole(module, name)).toBe(role)
  })
})
