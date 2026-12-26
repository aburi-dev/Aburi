import type { PageData } from "vitepress"

/** The repository file a page's text is written in, which for a generated page is not its template. */
export function sourceOf({
  relativePath,
  filePath,
}: Pick<PageData, "relativePath" | "filePath">): string {
  const [section, name] = relativePath.replace(/\.md$/, "").split("/")
  if (section === "showcase" && name !== undefined) {
    return name === "index" ? "docs/showcase/showcase.ts" : `examples/${name}/README.md`
  }
  if (section === "benchmarks") return "docs/benchmarks/page.ts"
  return `docs/${filePath}`
}
