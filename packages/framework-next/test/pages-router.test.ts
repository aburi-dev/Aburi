import { describe, expect, it } from "vitest"
import { pagesRoutedPathOf, recognizePagesRouterFile } from "../src/pages-router"

describe("recognizePagesRouterFile", () => {
  it.each<[string, string, string, boolean]>([
    ["pages/index.tsx", ".", "page", true],
    ["pages/blog/[slug].tsx", ".", "page", true],
    ["src/pages/about.jsx", ".", "page", true],
    ["apps/web/pages/docs/[[...slug]].js", "apps/web", "page", true],
    ["pages/blog/_app.tsx", ".", "page", true],
    ["pages/_offline.tsx", ".", "page", true],
    ["pages/api.ts", ".", "api-route", true],
    ["src/pages/api.tsx", ".", "api-route", true],
    ["pages/api/hello.ts", ".", "api-route", true],
    ["src/pages/api/users/[id].ts", ".", "api-route", true],
    ["pages/_app.tsx", ".", "app", false],
    ["pages/_document.tsx", ".", "document", false],
    ["pages/_error.tsx", ".", "error", false],
    ["pages/500.tsx", ".", "error", true],
    ["pages/404.tsx", ".", "not-found", true],
  ])("reads %s under the project at %s as a %s, routed: %s", (path, project, role, routed) => {
    expect(recognizePagesRouterFile(path, project)).toEqual({ role, routed })
  })

  it.each([
    ["pages/styles.css", ".", "a file Next.js does not read by its extension"],
    ["lib/pages/index.tsx", ".", "a pages/ below the project directory"],
    ["apps/web/pages/index.tsx", ".", "a pages/ of another project"],
    ["src/components/pages/index.tsx", ".", "a pages/ inside src/ but not directly"],
  ])("returns null for %s under the project at %s: %s", (path, project) => {
    expect(recognizePagesRouterFile(path, project)).toBeNull()
  })
})

describe("pagesRoutedPathOf", () => {
  it.each([
    ["pages/index.tsx", ".", "/"],
    ["pages/about.tsx", ".", "/about"],
    ["pages/blog/index.tsx", ".", "/blog"],
    ["src/pages/blog/[slug].tsx", ".", "/blog/{slug}"],
    ["pages/docs/[...path].tsx", ".", "/docs/{path}/{...}"],
    ["pages/shop/[[...filters]].tsx", ".", "/shop/{filters...}"],
    ["apps/web/pages/api/invoices/[id].ts", "apps/web", "/api/invoices/{id}"],
    ["pages/api/index.ts", ".", "/api"],
    ["pages/api.ts", ".", "/api"],
    ["pages/404.tsx", ".", "/404"],
    ["pages/500.tsx", ".", "/500"],
    ["pages/_offline.tsx", ".", "/_offline"],
    ["pages/blog/_error.tsx", ".", "/blog/_error"],
  ])("routes %s under the project at %s to %s", (path, project, routed) => {
    expect(pagesRoutedPathOf(path, project)).toBe(routed)
  })

  it.each(["pages/_app.tsx", "pages/_document.tsx", "pages/_error.tsx", "lib/index.ts"])(
    "returns null for %s, which no request reaches by its own path",
    (path) => {
      expect(pagesRoutedPathOf(path, ".")).toBeNull()
    },
  )
})
