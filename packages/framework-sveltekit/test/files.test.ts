import { describe, expect, it } from "vitest"
import { recognizeSvelteKitFile, routePath, type SvelteKitFile } from "../src/index"

const route = (module: string, path: string) => ({ kind: "route", module, path })
const hooks = (module: string) => ({ kind: "hooks", module })

describe("recognizeSvelteKitFile — the modules SvelteKit reads in a project", () => {
  it.each<[string, string, unknown]>([
    ["src/routes/+page.server.ts", ".", route("page-server", "/")],
    ["src/routes/api/items/+server.ts", ".", route("server", "/api/items")],
    ["src/routes/blog/[slug]/+page.ts", ".", route("page", "/blog/[slug]")],
    ["src/routes/(app)/dashboard/+layout.server.js", ".", route("layout-server", "/dashboard")],
    ["src/routes/(app)/+layout.ts", ".", route("layout", "/")],
    ["apps/web/src/routes/+page.server.ts", "apps/web", route("page-server", "/")],
    ["src/hooks.server.ts", ".", hooks("server-hooks")],
    ["src/hooks.client.js", ".", hooks("client-hooks")],
    ["src/hooks.ts", ".", hooks("universal-hooks")],
    ["src/hooks.server/index.ts", ".", hooks("server-hooks")],
    ["src/routes/+page.svelte", ".", null],
    ["src/routes/+page.server.tsx", ".", null],
    ["src/routes/+page.d.ts", ".", null],
    ["src/routes/blog/helpers.ts", ".", null],
    ["src/lib/+page.server.ts", ".", null],
    ["routes/+page.server.ts", ".", null],
    ["src/hooks.server/auth.ts", ".", null],
    ["src/lib/hooks.server.ts", ".", null],
    ["packages/ui/src/routes/+page.ts", "apps/web", null],
  ])("%s in the project at %s", (path, project, expected) => {
    expect(recognizeSvelteKitFile(path, project)).toEqual(expected as SvelteKitFile | null)
  })
})

describe("routePath — the URL path a route directory serves", () => {
  it.each<[string[], string]>([
    [[], "/"],
    [["about"], "/about"],
    [["blog", "[slug]"], "/blog/[slug]"],
    [["[[lang]]", "about"], "/[[lang]]/about"],
    [["files", "[...path]"], "/files/[...path]"],
    [["fruit", "[page=fruit]"], "/fruit/[page=fruit]"],
    [["(marketing)", "(nested)", "pricing"], "/pricing"],
    [["smileys", "[x+3a]-[x+29]"], "/smileys/:-)"],
    [["emoji", "[u+d83e][u+dd2a]"], "/emoji/\u{1f92a}"],
    [["emoji", "[u+1f92a]"], "/emoji/\u{1f92a}"],
    [["letters", "[u+48-69]"], "/letters/Hi"],
    [["broken", "[x+zz]"], "/broken/[x+zz]"],
  ])("%j", (directories, path) => {
    expect(routePath(directories)).toBe(path)
  })
})
