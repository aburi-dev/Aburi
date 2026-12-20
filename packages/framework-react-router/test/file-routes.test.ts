import { describe, expect, it } from "vitest"
import {
  type FileRoute,
  type FileRouteDirectory,
  fileRouteOf,
  folderRouteModules,
  ignoredPatterns,
} from "../src/flat-routes"

const ROUTES: FileRouteDirectory = { directory: "routes", ignored: ignoredPatterns([]), base: "" }

const route = (path: string, flags: Partial<FileRoute> = {}): FileRoute => ({
  path,
  index: false,
  pathless: false,
  ...flags,
})

describe("fileRouteOf — the route a module under the file-route directory is", () => {
  it.each<[string, FileRoute | null]>([
    ["routes/_index.tsx", route("/", { index: true })],
    ["routes/about.tsx", route("/about")],
    ["routes/concerts.trending.ts", route("/concerts/trending")],
    ["routes/concerts.$city.tsx", route("/concerts/:city")],
    ["routes/concerts._index.tsx", route("/concerts", { index: true })],
    ["routes/concerts_.mine.jsx", route("/concerts/mine")],
    ["routes/_auth.tsx", route("/", { pathless: true })],
    ["routes/_auth.login.tsx", route("/login")],
    ["routes/($lang).categories.tsx", route("/:lang?/categories")],
    ["routes/($lang)._index.tsx", route("/:lang?", { index: true })],
    ["routes/$.tsx", route("/*")],
    ["routes/files.$.js", route("/files/*")],
    ["routes/sitemap[.]xml.tsx", route("/sitemap.xml")],
    ["routes/[sitemap.xml].tsx", route("/sitemap.xml")],
    ["routes/weird-url.[_index].tsx", route("/weird-url/_index")],
    ["routes/dolla-bills-[$].tsx", route("/dolla-bills-$")],
    ["routes/reports.$id[.pdf].ts", route("/reports/:id.pdf")],
    ["routes/app/route.tsx", route("/app")],
    ["routes/app._index/index.tsx", route("/app", { index: true })],
    ["routes/app/helpers.ts", null],
    ["routes/app/nested/route.tsx", null],
    ["routes/notes.md", null],
    ["routes/.prettierrc.js", null],
    ["routes/.drafts/route.tsx", null],
    ["routes/a:b.tsx", null],
    ["components/Button.tsx", null],
  ])("%s", (relative, expected) => {
    expect(fileRouteOf(relative, ROUTES, false)).toEqual(expected)
  })

  it.each<[string, string | null, string, string | null]>([
    ["a segment", "admin", "routes/users.tsx", "/admin/users"],
    ["two segments", "admin/v1", "routes/_index.tsx", "/admin/v1"],
    ["one the config computes", null, "routes/users.tsx", null],
  ])("puts the routes under the base %s", (_case, base, relative, path) => {
    expect(fileRouteOf(relative, { ...ROUTES, base }, false)?.path).toBe(path)
  })

  it.each<[string, boolean, boolean]>([
    ["routes/app/index.tsx", false, true],
    ["routes/app/index.tsx", true, false],
    ["routes/app/route.tsx", true, true],
  ])("reads %s, beside a route module %s, as a route: %s", (relative, beside, routed) => {
    expect(fileRouteOf(relative, ROUTES, beside) !== null).toBe(routed)
  })

  it.each<[string, string[]]>([
    [
      "app/routes/app/index.tsx",
      [
        "app/routes/app/route.js",
        "app/routes/app/route.jsx",
        "app/routes/app/route.ts",
        "app/routes/app/route.tsx",
      ],
    ],
    ["app/routes/app/route.tsx", []],
    ["app/routes/app/helpers.ts", []],
  ])("looks beside %s for the route modules that would win", (path, expected) => {
    expect(folderRouteModules(path)).toEqual(expected)
  })

  it.each<[string, string[], string, boolean]>([
    ["a file", ["routes/home.tsx"], "routes/home.tsx", false],
    ["a folder route by its folder", ["routes/staff"], "routes/staff/route.tsx", false],
    ["every match of a star", ["**/*.css.ts"], "routes/theme.css.ts", false],
    ["one of a brace's names", ["routes/{a,b}.tsx"], "routes/b.tsx", false],
    ["a character class", ["**/*.test.[jt]sx"], "routes/a.test.tsx", false],
    ["an extglob", ["**/*.@(test|spec).tsx"], "routes/a.spec.tsx", false],
    ["a folder by a final globstar", ["**/components/**"], "routes/components/index.tsx", false],
    ["what a negated glob does not name", ["!routes/home.tsx"], "routes/about.tsx", false],
    ["no file a negated glob names", ["!routes/home.tsx"], "routes/home.tsx", true],
    ["no folder a negated globstar names", ["!routes/staff/**"], "routes/staff/route.tsx", true],
    ["no other file", ["routes/home.tsx"], "routes/about.tsx", true],
  ])("leaves out what ignoredRouteFiles names: %s", (_case, globs, relative, routed) => {
    const routes = { ...ROUTES, ignored: ignoredPatterns(globs) }
    expect(fileRouteOf(relative, routes, false) !== null).toBe(routed)
  })
})
