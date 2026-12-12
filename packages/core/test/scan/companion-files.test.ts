import { component, noopRegistry, useScratchWorkspace } from "@aburi/test-support"
import type { CompanionFile, Component, FrameworkPlugin } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { scanStubs, stubFrameworkPlugin } from "../fixtures/plugins"
import { CONSUMER, moduleLanguage, newRecorder, writeModules } from "../fixtures/stub-modules"

const workspace = useScratchWorkspace("companion-files")

const TABLE = "src/routes.stub"
const MISSING = "src/missing.stub"
const UNROUTED = "src/notes.txt"

type Seen = Map<string, ReadonlyMap<string, CompanionFile | null>>

/** Names `paths` for the consumer and remembers what each of its classifications was handed. */
function reading(name: string, paths: readonly string[], seen: Seen): FrameworkPlugin {
  return stubFrameworkPlugin(name, {
    companionFiles: (ctx) => (ctx.file.path === CONSUMER ? paths : []),
    classifySymbol: (_symbol, ctx) => {
      if (ctx.file.path === CONSUMER) seen.set(name, ctx.companions)
      return null
    },
  })
}

async function scanned(
  frameworks: readonly FrameworkPlugin[],
  components: readonly Component[] = [],
) {
  const recorder = newRecorder()
  const result = await scanStubs(workspace.root, {
    languages: [moduleLanguage({ recorder })],
    frameworks: [...frameworks],
    registry: noopRegistry,
    components: [...components],
  })
  return { result, recorder }
}

describe("scan — the files a framework plugin reads beside the one it classifies", () => {
  it("hands every plugin each file any of them names, parsed once, or null where the scan reads none", async () => {
    await writeModules(workspace, { [CONSUMER]: {}, [TABLE]: { exports: ["home"] } })
    await workspace.writeSource(UNROUTED, "not a module")
    const seen: Seen = new Map()

    const { recorder } = await scanned([
      reading("framework-first", [TABLE, MISSING], seen),
      reading("framework-second", [TABLE, UNROUTED], seen),
    ])

    const handed = seen.get("framework-first")
    expect(seen.get("framework-second")).toBe(handed)
    expect([...(handed?.keys() ?? [])]).toEqual([TABLE, MISSING, UNROUTED])
    expect(handed?.get(TABLE)?.file).toEqual({
      path: TABLE,
      content: JSON.stringify({ exports: ["home"] }),
    })
    expect(handed?.get(TABLE)?.tree).toEqual({ file: TABLE })
    expect(handed?.get(MISSING)).toBeNull()
    expect(handed?.get(UNROUTED)).toBeNull()
    // Once for its own extraction and once beside the consumer.
    expect(recorder.parsed.filter((path) => path === TABLE)).toHaveLength(2)
  })

  it("releases each tree it opened once the file's Symbols are classified", async () => {
    await writeModules(workspace, { [CONSUMER]: {}, [TABLE]: {} })
    const released: unknown[][] = []
    const watching = stubFrameworkPlugin("framework-watching", {
      companionFiles: (ctx) => (ctx.file.path === CONSUMER ? [TABLE] : []),
      classifySymbol: (_symbol, ctx) => {
        if (ctx.file.path === CONSUMER) released.push([...recorder.released])
        return null
      },
    })
    const recorder = newRecorder()

    await scanStubs(workspace.root, {
      languages: [moduleLanguage({ recorder })],
      frameworks: [watching],
      registry: noopRegistry,
    })

    expect(released[0]).not.toContainEqual({ file: TABLE })
    expect(recorder.released.filter((tree) => (tree as { file: string }).file === TABLE)).toEqual([
      { file: TABLE },
      { file: TABLE },
    ])
  })

  it("asks no plugin the evidence for the file rules out", async () => {
    await writeModules(workspace, { [CONSUMER]: {}, [TABLE]: {} })
    const asked: string[] = []
    const plugin = stubFrameworkPlugin("framework-nest", {
      companionFiles: (ctx) => {
        asked.push(ctx.file.path)
        return [TABLE]
      },
    })
    const ruledOut: FrameworkPlugin = {
      ...plugin,
      manifest: {
        ...plugin.manifest,
        provides: { ...plugin.manifest.provides, frameworks: ["nestjs"] },
      },
    }

    await scanned(
      [ruledOut],
      [component({ id: "app", name: "app", roots: ["src"], frameworks: ["express"] })],
    )

    expect(asked).toEqual([])
  })

  it("withdraws the file a plugin names no list of paths for", async () => {
    await writeModules(workspace, { [CONSUMER]: {}, [TABLE]: {} })
    const answering = stubFrameworkPlugin("framework-answering", {
      companionFiles: (ctx) =>
        (ctx.file.path === CONSUMER ? TABLE : []) as unknown as readonly string[],
    })

    const { result } = await scanned([answering])

    expect(result.extractionFailures).toEqual([
      {
        file: CONSUMER,
        message: "framework-answering: companionFiles returned a string, not a list of paths",
      },
    ])
  })
})
