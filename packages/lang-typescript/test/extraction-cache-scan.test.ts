import { join } from "node:path"
import { serializeCanonical } from "@aburi/core"
import { scanWith } from "@aburi/test-harness"
import { recordingLogger, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { langTypescriptPlugin } from "../src/index"

const workspace = useScratchWorkspace("extraction-cache-scan")
const store = useScratchWorkspace("extraction-cache-scan-store")

const SOURCES = {
  "src/main.ts": 'import { util } from "@app/util"\nexport function main() {\n  return util()\n}\n',
  "src/other.ts": "export function other() {\n  return 1\n}\n",
  "libs/a/util.ts": "export function util() {\n  return 1\n}\n",
  "libs/b/util.ts": "export function util() {\n  return 2\n}\n",
}
const FILES = Object.keys(SOURCES).length

async function write(files: Readonly<Record<string, string | object>>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await workspace.writeSource(
      path,
      typeof content === "string" ? content : JSON.stringify(content),
    )
  }
}

const tsconfig = (paths: Record<string, string[]>) => ({
  "tsconfig.json": { compilerOptions: { paths } },
})

interface Scanned {
  readonly ir: string
  readonly warnings: readonly string[]
  readonly fromCache: string | undefined
}

async function scanned(cache = true): Promise<Scanned> {
  const logger = recordingLogger()
  const { ir } = await scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin] },
    {},
    {
      logger,
      ...(cache ? { cache: { directory: join(store.root, "cache"), identity: "one" } } : {}),
    },
  )
  return {
    ir: serializeCanonical(ir),
    warnings: logger.warnings,
    fromCache: logger.debugs
      .map((logged) => logged.message)
      .find((message) => message.includes("came from the extraction cache")),
  }
}

describe("scan — the extraction cache over the TypeScript import resolver", () => {
  it("extracts again the file whose path alias now leads elsewhere, and only that file", async () => {
    await write({ ...SOURCES, ...tsconfig({ "@app/*": ["libs/a/*"] }) })
    const earlier = await scanned()
    await write(tsconfig({ "@app/*": ["libs/b/*"] }))

    const warm = await scanned()
    const cold = await scanned(false)

    expect(warm.ir).toBe(cold.ir)
    expect(warm.ir).not.toBe(earlier.ir)
    expect(warm.fromCache).toContain(`${FILES - 1} of ${FILES} files`)
  })

  it("no longer says a warning about the config once its cause is gone, though every alias still leads where it did", async () => {
    await write({ ...SOURCES, ...tsconfig({ "@app/*": ["libs/a/*"], "@x/*/*": ["x/*"] }) })
    const broken = await scanned()
    await write(tsconfig({ "@app/*": ["libs/a/*"] }))

    const warm = await scanned()
    const cold = await scanned(false)

    expect(broken.warnings).toEqual([expect.stringContaining('the paths key "@x/*/*"')])
    expect(warm.warnings).toEqual(cold.warnings)
    expect(warm.ir).toBe(cold.ir)
    expect(warm.fromCache).toContain(`${FILES} of ${FILES} files`)
  })
})
