import { describe, expect, it } from "vitest"
import { routedPathOf } from "../src/app-router"
import { nextProjectDirectory, recognizeAppRouterFile, recognizeMiddlewareFile } from "../src/index"

describe("recognizeAppRouterFile", () => {
  it.each([
    ["app/page.tsx", ".", "page"],
    ["app/dashboard/page.tsx", ".", "page"],
    ["src/app/dashboard/page.tsx", ".", "page"],
    ["apps/web/app/(marketing)/pricing/page.tsx", "apps/web", "page"],
    ["packages/web/src/app/dashboard/page.jsx", "packages/web", "page"],
    ["apps/app/app/page.tsx", "apps/app", "page"],
    ["apps/shop/src/app/checkout/pay/page.tsx", "apps/shop", "page"],
    ["_legacy/web/app/page.tsx", "_legacy/web", "page"],
    ["app/%5Fstyle/page.tsx", ".", "page"],
    ["app/@modal/(.)photo/page.tsx", ".", "page"],
    ["app/dashboard/settings/layout.tsx", ".", "layout"],
    ["app/template.tsx", ".", "template"],
    ["app/loading.tsx", ".", "loading"],
    ["app/error.tsx", ".", "error"],
    ["app/not-found.tsx", ".", "not-found"],
    ["app/api/users/route.ts", ".", "route"],
    ["app/api/route.js", ".", "route"],
    ["app/api/og/route.tsx", ".", "route"],
    ["app/api/og/route.jsx", ".", "route"],
  ])("recognizes %s under the project at %s as a %s", (path, root, role) => {
    expect(recognizeAppRouterFile(path, root)).toEqual({ role })
  })

  it.each([
    ["src/page.tsx", ".", "no app/ directory"],
    ["apps/foo/page.tsx", ".", "`apps` is not `app`"],
    ["app-config/page.tsx", ".", "`app-config` is not `app`"],
    ["apps/web/app/page.tsx", ".", "an `app` below the project directory"],
    ["apps/app/components/loading.tsx", "apps/app", "a project directory named `app`"],
    ["lib/app/page.tsx", ".", "an `app` below another directory"],
    ["src/lib/app/page.tsx", ".", "an `app` below `src/lib`"],
    ["packages/web/app/page.tsx", "apps/web", "a file outside the project directory"],
    ["app/components/loading.tsx", "app", "a project directory named `app` at the top"],
    ["app/web/components/loading.tsx", "app/web", "a project inside a top-level `app`"],
    ["packages/app/ui/src/error.tsx", "packages/app/ui", "a project inside a directory `app`"],
    ["apps/web/app/page.tsx", "apps/web/app", "a project directory that is itself `app`"],
    ["apps/shop/app/_internal/page.tsx", "apps/shop", "a private folder below the project"],
    ["app/_components/error.tsx", ".", "a private folder"],
    ["src/app/dashboard/_lib/route.ts", ".", "a folder below a private one"],
    ["src/lib/utils.ts", ".", "not a special file name"],
    ["app/default.tsx", ".", "a special file not covered"],
    ["app/global-error.tsx", ".", "a special file not covered"],
    ["app/Page.tsx", ".", "the base name is case-sensitive"],
    ["app/Layout.tsx", ".", "the base name is case-sensitive"],
    ["app/lib/page.ts.bak", ".", "an unrecognized extension"],
    ["app/page.mdx", ".", "an unrecognized extension"],
    ["src/page.py", ".", "an unrecognized extension"],
    ["app\\dashboard\\page.tsx", ".", "separated by backslashes"],
    ["app/page", ".", "no extension"],
    ["app/", ".", "no file name"],
    ["", ".", "empty"],
  ])("returns null for %j under the project at %s — %s", (path, root) => {
    expect(recognizeAppRouterFile(path, root)).toBeNull()
  })
})

describe("recognizeMiddlewareFile", () => {
  it.each([
    ["middleware.ts", ".", "middleware"],
    ["src/middleware.js", ".", "middleware"],
    ["proxy.ts", ".", "proxy"],
    ["apps/web/src/proxy.tsx", "apps/web", "proxy"],
  ])("recognizes %s under the project at %s, exporting %s", (path, root, name) => {
    expect(recognizeMiddlewareFile(path, root)).toEqual({ export: name })
  })

  it.each([
    ["lib/middleware.ts", "."],
    ["app/middleware.ts", "."],
    ["apps/web/middleware.ts", "."],
    ["Middleware.ts", "."],
    ["middleware.mjs", "."],
    ["src/auth/proxy.ts", "."],
    ["apps/shop/src/app/checkout/middleware.ts", "apps/shop"],
  ])("returns null for %s under the project at %s", (path, root) => {
    expect(recognizeMiddlewareFile(path, root)).toBeNull()
  })
})

describe("nextProjectDirectory", () => {
  it.each<[string, string | null, string, string]>([
    [".", ".", ".", "the workspace root's package"],
    [".", "web", "web", "a package below the root, which no workspace lists"],
    ["apps", "apps/web", "apps/web", "a package below a coarse root"],
    ["apps/web", "apps/web", "apps/web", "the root's own package"],
    ["apps/web", "apps/web/e2e", "apps/web/e2e", "a package nested in the root's"],
    ["apps/web/app", "apps/web", "apps/web", "a root that is the package's App Router"],
    [
      "apps/shop/src/app/checkout",
      "apps/shop",
      "apps/shop",
      "a root inside the package's App Router",
    ],
    ["app/web", ".", ".", "a root inside the App Router of the package above it"],
    ["app/web", "app/web", "app/web", "a package inside a top-level `app`"],
    [
      "apps/web/src",
      "apps/web",
      "apps/web/src",
      "a root below the package, outside its App Router",
    ],
    [
      "apps/shop/src/app/checkout",
      null,
      "apps/shop",
      "a root inside a `src/app`, under no package",
    ],
    [
      "apps/shop/src/app/checkout",
      ".",
      "apps/shop",
      "a root inside a `src/app` the package above does not route",
    ],
    ["apps/web/app", ".", "apps/web", "a root named `app` below the package above it"],
    ["apps/app", null, "apps/app", "a root named `app`, under no package"],
    ["apps/web/pages", "apps/web", "apps/web", "a root that is the package's Pages Router"],
    ["apps/web/src/pages/admin", null, "apps/web", "a root inside a `src/pages`, under no package"],
    ["apps/web/pages", ".", "apps/web", "a root named `pages` below the package above it"],
    ["packages/ui", null, "packages/ui", "a root under no package"],
  ])("for the root %s under the package at %s, is %s: %s", (root, packageRoot, project) => {
    expect(nextProjectDirectory(root, packageRoot)).toBe(project)
  })
})

describe("routedPathOf", () => {
  it.each([
    ["app/route.ts", ".", "/"],
    ["app/api/users/route.ts", ".", "/api/users"],
    ["src/app/api/users/route.ts", ".", "/api/users"],
    ["apps/web/app/api/users/route.ts", "apps/web", "/api/users"],
    ["app/(admin)/api/users/route.ts", ".", "/api/users"],
    ["app/@panel/api/route.ts", ".", "/api"],
    ["app/api/users/[id]/route.ts", ".", "/api/users/{id}"],
    ["app/api/files/[...path]/route.ts", ".", "/api/files/{path...}"],
    ["app/api/docs/[[...slug]]/route.ts", ".", "/api/docs/{slug...}"],
    ["app/%5Finternal/route.ts", ".", "/_internal"],
  ])("routes %s under the project at %s to %s", (file, root, path) => {
    expect(routedPathOf(file, root)).toBe(path)
  })

  it.each([
    ["app/@modal/(.)photo/route.ts", "an intercepting segment"],
    ["src/lib/route.ts", "a file outside app/"],
  ])("returns null for %s — %s", (file) => {
    expect(routedPathOf(file, ".")).toBeNull()
  })
})
