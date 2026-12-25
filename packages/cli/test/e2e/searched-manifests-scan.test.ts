import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import type { IR } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { runScan } from "../../src"
import { writeConfig } from "../workspace"

const workspace = useScratchWorkspace("searched-manifests-e2e")

interface Project {
  readonly language: string
  readonly files: Readonly<Record<string, string>>
  /** The same two paths in every language, each a manifest its search finds and one it cannot read. */
  readonly vendored: Readonly<Record<string, string>>
  readonly warning: string
}

/** Each root is a project whose source file imports something, so its resolver reads the manifests too. */
const PROJECTS: readonly Project[] = [
  {
    language: "lang-rust",
    files: {
      "Cargo.toml": '[package]\nname = "app"\n',
      "src/lib.rs": "pub mod util;\npub fn run() -> u32 { util::helper() }\n",
      "src/util.rs": "pub fn helper() -> u32 { 1 }\n",
    },
    vendored: {
      "vendor/kit/Cargo.toml": '[package]\nname = "kit"\n',
      "vendor/kit/src/lib.rs": "pub fn kit() -> u32 { 1 }\n",
      "vendor/broken/Cargo.toml": "[package\n",
    },
    warning:
      "vendor/broken/Cargo.toml is not TOML that parses, at line 1, column 9: illegal character in key, so the search for Cargo packages passes over it.",
  },
  {
    language: "lang-go",
    files: {
      "go.mod": "module example.com/app\n",
      "main.go": 'package app\n\nimport "os"\n\nfunc Run() string { return os.Getenv("A") }\n',
    },
    vendored: {
      "third_party/kit/go.mod": "module example.com/kit\n",
      "third_party/kit/kit.go": "package kit\n\nfunc Kit() int { return 1 }\n",
      "third_party/broken/go.mod": 'module "example.com/broken\n',
    },
    warning:
      "third_party/broken/go.mod:1: a quoted argument is not closed, so what it declares cannot be read, and the search for Go modules passes over it.",
  },
  {
    language: "lang-python",
    files: {
      "apps/web/pyproject.toml": '[project]\nname = "app"\n',
      "apps/web/web/__init__.py": "import os\n\ndef run():\n    return os.getcwd()\n",
    },
    vendored: {
      "vendor/kit/pyproject.toml": '[project]\nname = "kit"\n',
      "vendor/kit/kit.py": "def kit():\n    return 1\n",
      "vendor/broken/pyproject.toml": "[tool.poetry\n",
    },
    warning:
      "vendor/broken/pyproject.toml is not TOML that parses, at line 1, column 13: illegal character in key, so the search for Python projects passes over it.",
  },
]

async function scanWith(
  { language, files, vendored }: Project,
  ignore: readonly string[],
): Promise<{ components: string[]; warnings: string[] }> {
  for (const [file, text] of Object.entries({ ...files, ...vendored })) {
    await workspace.writeSource(file, text)
  }
  await writeConfig(workspace.root, { languages: [language], ignore: [...ignore] })
  const warnings: string[] = []
  const report = await runScan({
    cwd: workspace.root,
    outputDir: resolve(workspace.root, "out"),
    format: "json",
    log: (line, level) => {
      if (level === "warn") warnings.push(line)
    },
  })
  const ir = JSON.parse(await readFile(report.irPath as string, "utf8")) as IR
  return { components: ir.components.map(({ id }) => id), warnings }
}

describe("e2e: the manifests aburi scan searches the tree for", () => {
  it.each(PROJECTS)(
    "warns once of one $language cannot read, though detection and imports both search",
    async (project) => {
      const { components, warnings } = await scanWith(project, [])

      expect(components).toEqual(["app", "kit"])
      expect(warnings).toEqual([`warn: ${project.warning}\n`])
    },
  )

  it.each(PROJECTS)(
    "reads none of $language in a directory the config ignores, which holds no Component",
    async (project) => {
      const { components, warnings } = await scanWith(project, ["vendor/**", "third_party/**"])

      expect(components).toEqual(["app"])
      expect(warnings).toEqual([])
    },
  )
})
