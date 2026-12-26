import { describe, expect, it } from "vitest"
import { sourceOf } from "../.vitepress/source"

describe("sourceOf — the file a page's edit link opens", () => {
  it.each([
    ["guide/configuration.md", "guide/configuration.md", "docs/guide/configuration.md"],
    ["index.md", "index.md", "docs/index.md"],
    [
      "showcase/express-user-routes.md",
      "showcase/[slug].md",
      "examples/express-user-routes/README.md",
    ],
    ["showcase/index.md", "showcase/[slug].md", "docs/showcase/showcase.ts"],
    ["benchmarks/index.md", "benchmarks/[page].md", "docs/benchmarks/page.ts"],
  ])("%s, rendered from %s, is written in %s", (relativePath, filePath, source) => {
    expect(sourceOf({ relativePath, filePath })).toBe(source)
  })
})
