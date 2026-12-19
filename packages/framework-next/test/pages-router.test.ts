import { describe, expect, it } from "vitest"
import { pagesRoutedPathOf, recognizePagesRouterFile } from "../src/index"

describe("recognizePagesRouterFile", () => {
  it.each([
    ["pages/index.tsx", ".", "page"],
    ["pages/blog/[slug].tsx", ".", "page"],
    ["src/pages/about.jsx", ".", "page"],
    ["apps/web/pages/docs/[[...slug]].js", "apps/web", "page"],
    ["pages/blog/_app.tsx", ".", "page"],
    ["pages/api.ts", ".", "page"],
    ["pages/api/hello.ts", ".", "api-route"],
    ["pages/api/index.js", ".", "api-route"],
    ["src/pages/api/users/[id].ts", ".", "api-route"],
    ["pages/_app.tsx", ".", "app"],
    ["pages/_document.tsx", ".", "document"],
    ["pages/_error.tsx", ".", "error"],
    ["pages/500.tsx", ".", "error"],
    ["pages/404.tsx", ".", "not-found"],
  ])("reads %s under the project at %s as a %s", (path, project, role) => {
    expect(recognizePagesRouterFile(path, project)).toEqual({ role })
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
    ["pages/docs/[...path].tsx", ".", "/docs/{path...}"],
    ["pages/shop/[[...filters]].tsx", ".", "/shop/{filters...}"],
    ["apps/web/pages/api/invoices/[id].ts", "apps/web", "/api/invoices/{id}"],
    ["pages/api/index.ts", ".", "/api"],
    ["pages/404.tsx", ".", "/404"],
    ["pages/500.tsx", ".", "/500"],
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
