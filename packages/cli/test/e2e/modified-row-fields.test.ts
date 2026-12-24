import { prismaEffectsPlugin } from "@aburi/effects-prisma"
import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { projectDiff } from "@aburi/markdown-projection"
import { diffIRs, type PluginLineup, scanWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"

const lineup: PluginLineup = {
  languages: [langTypescriptPlugin],
  effects: [prismaEffectsPlugin],
}

const QUEUE_BASE = `export function drain(queue: string[]): number {
  let n = 0
  for (const item of queue) {
    n += item.length
  }
  return n
}
`

const QUEUE_HEAD = `export function drain(queue: string[]): number {
  let n = 0
  while (queue.length > 0) {
    n += queue.pop()!.length
  }
  return n
}
`

const USERS_BASE = `import { PrismaClient } from "@prisma/client"
const prisma = new PrismaClient()
export async function createUser(data: { name: string }, audit: boolean) {
  if (!data.name) throw new Error("name required")
  return prisma.user.create({ data })
}
`

// One argument more than `create` takes is what lowers effects-prisma's confidence.
const USERS_HEAD = `import { PrismaClient } from "@prisma/client"
const prisma = new PrismaClient()
export async function createUser(data: { name: string }, audit: boolean) {
  if (!data.name || data.name.length > 64) throw new Error("name required")
  return prisma.user.create({ data }, audit)
}
`

const GUARDS_BASE = `export function check(a: number, b: number): void {
  if (a < 0) throw new RangeError("a")
  if (b < 0) throw new RangeError("b")
}
`

const GUARDS_HEAD = `export function check(a: number, b: number): void {
  if (a <= 0) throw new RangeError("a")
  if (b < 0) throw new RangeError("b")
}
`

const LOOPS_BASE = `export function run(items: string[]): number {
  let n = 0
  for (const item of items) n += item.length
  do {
    n -= 1
  } while (n > 100)
  return n
}
`

const LOOPS_HEAD = `export function run(items: string[]): number {
  let n = 0
  while (items.length > 0) n += items.pop()!.length
  return n
}
`

const CHECKOUT_BASE = `export function checkout(items: number[], credit: number, total: number): number {
  if (items.length === 0) throw new Error("empty cart")
  if (credit < total) throw new Error("insufficient credit")
  return credit - total
}
`

const CHECKOUT_HEAD = `export function checkout(items: number[], credit: number, total: number): number {
  if (items.length < 1) throw new Error("empty cart")
  if (credit <= total) throw new Error("insufficient credit")
  return credit - total
}
`

const SOURCES = [
  ["src/queue.ts", { base: QUEUE_BASE, head: QUEUE_HEAD }],
  ["src/users.ts", { base: USERS_BASE, head: USERS_HEAD }],
  ["src/guards.ts", { base: GUARDS_BASE, head: GUARDS_HEAD }],
  ["src/loops.ts", { base: LOOPS_BASE, head: LOOPS_HEAD }],
  ["src/checkout.ts", { base: CHECKOUT_BASE, head: CHECKOUT_HEAD }],
] as const

const workspace = useScratchWorkspace("modified-row-fields")

describe("e2e diff to Markdown — modified elements beside the base elements the diff paired them with", () => {
  it("sets the base loop, condition and confidence beside the head ones", async () => {
    for (const [file, source] of SOURCES) await workspace.writeSource(file, source.base)
    const base = await scanWith(workspace.root, lineup)
    for (const [file, source] of SOURCES) await workspace.writeSource(file, source.head)
    const head = await scanWith(workspace.root, lineup)

    const md = projectDiff(diffIRs(base.ir, head.ir))

    expect(md).toContain(
      "### `drain` *(function)*\n**File**: `src/queue.ts:1`\n\n```diff\n- loop       const item of queue (for)  base L3\n+ loop       queue.length > 0 (while)  L3\n",
    )
    expect(md).toContain(
      [
        "- guard      !data.name  base L4",
        "+ guard      !data.name || data.name.length > 64  L4",
        "- effect     db.write prisma.user.create  base L5 [effects-prisma]",
        "+ effect     db.write prisma.user.create  L5 [effects-prisma] ⚠ medium",
      ].join("\n"),
    )
    expect(md).toContain("- guard      a < 0  base L2\n+ guard      a <= 0  L2\n")
    expect(md).toContain(
      [
        "- loop       n > 100 (do)  base L4",
        "- loop       const item of items (for)  base L3",
        "+ loop       items.length > 0 (while)  L3",
      ].join("\n"),
    )
    expect(md).toContain(
      [
        "- guard      items.length === 0  base L2",
        "+ guard      items.length < 1  L2",
        "- guard      credit < total  base L3",
        "+ guard      credit <= total  L3",
      ].join("\n"),
    )
  })

  it.each([
    [
      "two guards swapped",
      `export function authorize(user: User): string {
  if (user.banned) throw new Error("banned")
  if (user.admin) return "all"
  return "own"
}
`,
      `export function authorize(user: User): string {
  if (user.admin) return "all"
  if (user.banned) throw new Error("banned")
  return "own"
}
`,
      ["- guard      user.admin  base L3  # order", "+ guard      user.admin  L2  # order"],
    ],
    [
      "an object constant's keys swapped",
      "export const LIMITS = {\n  free: 10,\n  pro: 100,\n}\n",
      "export const LIMITS = {\n  pro: 100,\n  free: 10,\n}\n",
      ["- value      free: 10  base L2  # order", "+ value      free: 10  L3  # order"],
    ],
  ])("names the rule that moved, with %s", async (_, before, after, lines) => {
    await workspace.writeSource("src/a.ts", before)
    const base = await scanWith(workspace.root, lineup)
    await workspace.writeSource("src/a.ts", after)
    const head = await scanWith(workspace.root, lineup)

    const md = projectDiff(diffIRs(base.ir, head.ir))
    expect(md).toContain(lines.join("\n"))
    expect(md).not.toContain("no field-level detail")
  })
})
