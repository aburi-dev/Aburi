import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { projectDiff } from "@aburi/markdown-projection"
import { diffIRs, scanWithoutWarnings } from "@aburi/test-harness"
import { sectionOf, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"

const workspace = useScratchWorkspace("internal-api")

const cache = (found: string, parts: string) => `export class Cache {
  readonly #entries = new Map<string, string>()

  get(key: string): string | ${found} {
    return this.#lookup(key)
  }

  #lookup(key: string): string | ${found} {
    return this.#entries.get(key)!
  }
}

function joinParts(parts: ${parts}, separator: string): string {
  return parts.join(separator)
}

export function keyOf(parts: string[]): string {
  return joinParts(parts, "/")
}
`

const pool = (options: string) => `class Pool {
  open(${options}) {
    return connect(this)
  }
}

module.exports = { Pool }
`

async function reportOfEdit(file: string, before: string, after: string): Promise<string> {
  const scan = () => scanWithoutWarnings(workspace.root, { languages: [langTypescriptPlugin] })
  await workspace.writeSource(file, before)
  const base = await scan()
  await workspace.writeSource(file, after)
  const head = await scan()
  return projectDiff(diffIRs(base, head), { head })
}

const headings = (section: string[]) => section.filter((line) => line.startsWith("### "))

describe("e2e diff to Markdown — whose API changed", () => {
  it("lists what a module keeps to itself apart from what it exports", async () => {
    const report = await reportOfEdit(
      "src/cache.ts",
      cache("null", "string[]"),
      cache("undefined", "readonly string[]"),
    )
    expect(headings(sectionOf(report, "## ⚠ API changes"))).toEqual(["### `Cache.get` *(method)*"])
    expect(headings(sectionOf(report, "## 🔩 Internal API changes"))).toEqual([
      "### `Cache.#lookup` *(method)*",
      "### `joinParts` *(function)*",
    ])
  })

  it("keeps every API change of a CommonJS module, whose exports a scan does not read", async () => {
    const report = await reportOfEdit("src/pool.js", pool("url"), pool("url, options"))
    expect(headings(sectionOf(report, "## ⚠ API changes"))).toEqual(["### `Pool.open` *(method)*"])
  })
})
