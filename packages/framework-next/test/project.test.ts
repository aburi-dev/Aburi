import { describe, expect, it } from "vitest"
import { nextProjectDirectory } from "../src/index"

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
