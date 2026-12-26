import { makeDiff, sectionOf } from "@aburi/test-support"
import type { ModuleDirectiveChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, projectDiffSummaryLine } from "../src"
import { bytes, noteOf } from "./markdown"

const HEADING = "## 🧭 Module directives"

const lost = (file: string): ModuleDirectiveChange => ({
  file,
  added: [],
  removed: ["use client"],
})
const diffOf = (...moduleDirectives: ModuleDirectiveChange[]) => makeDiff({ moduleDirectives })

describe("projectDiff — Module directives", () => {
  it("writes a line for each directive lost and gained, beside the file that held it", () => {
    const md = projectDiff(
      diffOf(
        {
          file: "app/b.tsx",
          baseFile: "app/a.tsx",
          added: ["use cache"],
          removed: ["use client"],
        },
        lost("app/page.tsx"),
      ),
    )
    expect(sectionOf(md, HEADING)).toEqual([
      HEADING,
      "",
      "_What a bundler or a framework reads at the top of a module, such as where to run it._",
      "",
      "```diff",
      '- directive  "use client"  # app/a.tsx',
      '+ directive  "use cache"  # app/b.tsx',
      '- directive  "use client"  # app/page.tsx',
      "```",
      "",
    ])
  })

  it("names each module in a row where the lines do not fit", () => {
    const diff = diffOf(
      ...Array.from({ length: 20 }, (_, i) => ({
        file: `app/page${i + 10}.tsx`,
        added: ["use cache", "use server"],
        removed: ["use client"],
      })),
      lost("lib/form.tsx"),
    )
    const whole = projectDiff(diff)
    const capped = projectDiff(diff, { maxBytes: bytes(whole) - 1 })

    expect(noteOf(capped)).toContain("Module directives")
    const rows = sectionOf(capped, HEADING).filter((line) => line.startsWith("- "))
    expect([rows[0], ...rows.slice(-1)]).toEqual([
      '- `app/page10.tsx` — lost `"use client"`, gained `"use cache"`, `"use server"`',
      '- `lib/form.tsx` — lost `"use client"`',
    ])
  })

  it.each<[string, ModuleDirectiveChange[], string]>([
    ["one module", [lost("a.tsx")], "+0 -0 ~0 ↔0 ⤴0 · 1 module's directives changed"],
    [
      "two modules",
      [lost("a.tsx"), lost("b.tsx")],
      "+0 -0 ~0 ↔0 ⤴0 · 2 modules' directives changed",
    ],
    ["none", [], "+0 -0 ~0 ↔0 ⤴0"],
  ])("counts %s in the Summary", (_label, changes, line) => {
    expect(projectDiffSummaryLine(diffOf(...changes))).toBe(line)
  })

  it("reads a diff written before the list as one with nothing to say of it", () => {
    const { moduleDirectives: _, ...older } = diffOf()

    expect(projectDiff(older)).not.toContain("Module directives")
    expect(projectDiffSummaryLine(older)).toBe("+0 -0 ~0 ↔0 ⤴0")
  })
})
