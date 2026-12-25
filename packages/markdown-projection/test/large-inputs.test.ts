import {
  component,
  dependency,
  effect,
  makeDiff,
  makeIR,
  makeSymbol,
  sectionOf,
  sliceId,
  symbolId,
  zeroFp,
} from "@aburi/test-support"
import { type IR, representativeSymbol, type SymbolChange, type SymbolId } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectComponent, projectDiff, projectWorkspace } from "../src"

const LARGE = 200_000

/** The section is longer than one call's argument list can be, so it was never spread into one. */
function expectPastSpreadLimit(lines: readonly string[]): void {
  expect(() => {
    const probe: string[] = []
    probe.push(...lines)
  }).toThrow(RangeError)
}

// Each case is sized to pass the spread limit, not timed: a macOS runner that shares its cores with the
// other packages' suites runs them tens of times slower than they run alone.
describe("projections of workspace-sized lists", { timeout: 120_000 }, () => {
  it("renders a component page of 40,000 Symbols", () => {
    const symbols = Array.from({ length: 40_000 }, (_, i) =>
      makeSymbol({ id: `ts:src/d${i % 30}/m${i}.ts#f${i}`, name: `f${i}` }),
    )
    const md = projectComponent({
      component: component({ id: "app", name: "App" }),
      symbols,
      dependencies: [],
    })

    expect(md).toContain("`f39999`")
    expect(md).not.toContain("## Boundary effect surface")
    expectPastSpreadLimit(sectionOf(md, "## Symbols"))
  })

  it("renders a boundary effect surface of 200,000 Symbols", () => {
    const reads = [effect({ id: "db.read", target: "db.user.find", plugin: "effects-prisma" })]
    const symbols = Array.from({ length: LARGE }, (_, i) =>
      makeSymbol({
        id: `ts:src/routes.ts#f${i}`,
        name: `f${i}`,
        extKind: "framework:acme:route",
        effects: reads,
        fingerprint: zeroFp(),
      }),
    )
    const md = projectComponent({
      component: component({ id: "app", name: "App" }),
      symbols,
      dependencies: [],
    })

    expect(md).toContain("- `f199999` — db.read(`db.user.find`)")
    expectPastSpreadLimit(sectionOf(md, "## Boundary effect surface"))
  })

  it.each<[string, () => IR, string, string]>([
    [
      "skipped files",
      () => {
        const base = makeIR()
        const skippedFiles = Array.from({ length: LARGE }, (_, i) => ({
          path: `vendor/f${i}.ts`,
          reason: "parse-failed" as const,
        }))
        return { ...base, stats: { ...base.stats, totalFiles: LARGE, skippedFiles } }
      },
      "## Files not analysed",
      "  - `vendor/f199999.ts`",
    ],
    [
      "components",
      () =>
        makeIR({
          components: Array.from({ length: LARGE }, (_, i) =>
            component({ id: `c${i}`, name: `C${i}` }),
          ),
        }),
      "## Components",
      "| c199999 | `apps/c199999` | ts | — | 0 |",
    ],
    [
      "component dependencies",
      () =>
        makeIR({
          components: [component({ id: "hub", name: "Hub" })],
          dependencies: Array.from({ length: LARGE }, (_, i) =>
            dependency({ from: `c${i}`, to: "hub" }),
          ),
        }),
      "## Component dependencies",
      "- `c199999` → `hub` (via `import`)",
    ],
  ])("renders a workspace page of 200,000 %s", (_, ir, heading, line) => {
    const section = sectionOf(projectWorkspace(ir()), heading)

    expect(section).toContain(line)
    expectPastSpreadLimit(section)
  })

  it("renders a Slice of 20,000 members that one test helper calls, for 20,000 tests", () => {
    const COUNT = 20_000
    const id = (file: string, name: string) => symbolId(`ts:${file}#${name}`)
    const calling = (file: string, name: string, ...callees: SymbolId[]): SymbolChange => ({
      status: "added",
      symbol: makeSymbol({
        id: id(file, name),
        name,
        fingerprint: zeroFp(),
        ...(file.startsWith("test/") ? { inTestFile: true } : {}),
        calls: callees.map((resolved, line) => ({ target: resolved, line: line + 1, resolved })),
      }),
    })
    const served = Array.from({ length: COUNT }, (_, i) => id("src/a.ts", `f${i}`))
    const helper = id("test/set-up.ts", "setUp")
    const changes = [
      ...served.map((_, i) => calling("src/a.ts", `f${i}`)),
      calling("test/set-up.ts", "setUp", ...served),
      ...served.map((own, i) => calling(`test/t${i}.test.ts`, "test", helper, own)),
    ]
    const members = changes.map((change) => representativeSymbol(change).id)
    const md = projectDiff(
      makeDiff({ symbols: changes, slices: [{ id: sliceId("slice:ts:src/a.ts#f0"), members }] }),
    )

    const reached = `  - ${COUNT + 1} test symbols in \`test/set-up.ts\`, \`test/t0.test.ts\`, \`test/t1.test.ts\` and ${COUNT - 2} more reach this`
    const rows = sectionOf(md, "## 🧵 Slice View").filter((line) => line === reached)
    expect(rows).toHaveLength(COUNT)
  })

  it.each<[string, (i: number) => number | null]>([
    ["no calls between them", () => null],
    ["each calling the next", (i) => (i + 1 < LARGE ? i + 1 : null)],
  ])("renders a Slice of 200,000 members with %s", (_, callee) => {
    const id = (i: number) => symbolId(`ts:src/a.ts#f${i}`)
    const changes: SymbolChange[] = Array.from({ length: LARGE }, (_, i) => {
      const next = callee(i)
      return {
        status: "added",
        symbol: makeSymbol({
          id: id(i),
          name: `f${i}`,
          fingerprint: zeroFp(),
          calls: next === null ? [] : [{ target: `f${next}`, line: 2, resolved: id(next) }],
        }),
      }
    })
    const md = projectDiff(
      makeDiff({
        symbols: changes,
        slices: [{ id: sliceId("slice:ts:src/a.ts#f0"), members: changes.map((_, i) => id(i)) }],
      }),
    )

    expect(md).toContain(`(${LARGE} symbols)`)
    expectPastSpreadLimit(sectionOf(md, "## 🧵 Slice View"))
  })
})
