import { useScratchWorkspace } from "@aburi/test-support"
import type { DiffResult, LogicRename } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { diffOfEdit } from "./fixtures/scan"

const workspace = useScratchWorkspace("rename-only-logic")

interface Names {
  readonly field: string
  readonly release: string
  readonly param: string
  readonly count: string
  readonly emptyCheck: string
}

const BASE: Names = {
  field: "storedCats",
  release: "release",
  param: "name",
  count: "countAll",
  emptyCheck: "=== 0",
}

function shelter(names: Partial<Names> = {}): string {
  const { field, release, param, count, emptyCheck } = { ...BASE, ...names }
  return [
    `export function ${count}(list: string[]): number {`,
    '  if (list.length > 10) throw new Error("too many")',
    "  return list.length",
    "}",
    "",
    "export class Shelter {",
    `  private ${field}: string[] = []`,
    "",
    `  adopt(${param}: string): void {`,
    `    if (this.${field}.includes(${param})) throw new Error("already here")`,
    `    this.${field}.push(${param})`,
    "  }",
    "",
    `  ${release}(name: string): boolean {`,
    `    if (this.${field}.length ${emptyCheck}) return false`,
    `    return ${count}(this.${field}) > 0`,
    "  }",
    "",
    "  rehome(name: string): boolean {",
    `    if (!this.${release}(name)) throw new Error("not here")`,
    "    return true",
    "  }",
    "}",
    "",
  ].join("\n")
}

const field: LogicRename = { kind: "field", from: "Shelter.storedCats", to: "Shelter.cats" }

describe("diff — logic changes renames alone account for", () => {
  it.each([
    ["a field", { field: "cats" }, { "Shelter.adopt": [field], "Shelter.release": [field] }],
    [
      "a field, with a guard edited beside it",
      { field: "cats", emptyCheck: "< 1" },
      { "Shelter.adopt": [field], "Shelter.release": [] },
    ],
    [
      "a method the diff pairs under its new name",
      { release: "free" },
      {
        "Shelter.rehome": [{ kind: "symbol", from: "Shelter.release", to: "Shelter.free" }],
      },
    ],
    [
      "a function the diff pairs under its new name",
      { count: "countCats" },
      { "Shelter.release": [{ kind: "symbol", from: "countAll", to: "countCats" }] },
    ],
    [
      "a parameter",
      { param: "cat" },
      { "Shelter.adopt": [{ kind: "parameter", from: "name", to: "cat" }] },
    ],
  ])("names %s for each logic change it accounts for", async (_label, renamed, expected) => {
    const diff = await diffOfEdit(workspace, "src/shelter.ts", shelter(), shelter(renamed))
    expect(logicChanges(diff)).toEqual(expected)
  })

  it.each([
    [
      "a member that reads another field the class declares on both sides",
      [
        "export class Store {",
        "  private primary = new Map<string, string>()",
        "  private replica = new Map<string, string>()",
        "",
        "  read(key: string): string {",
        '    if (this.PICK.has(key)) return this.PICK.get(key) ?? ""',
        '    throw new Error("missing")',
        "  }",
        "}",
        "",
      ].join("\n"),
      { PICK: "primary" },
      { PICK: "replica" },
      "Store.read",
    ],
    [
      "a call the renamed function's new name now binds to a parameter",
      [
        "export function NAME(role: string): boolean {",
        '  if (role === "") throw new Error("no role")',
        '  return role === "admin"',
        "}",
        "",
        "export function allow(role: string, isOwner: (role: string) => boolean): boolean {",
        "  if (NAME(role)) return true",
        "  return isOwner(role)",
        "}",
        "",
      ].join("\n"),
      { NAME: "isAdmin" },
      { NAME: "isOwner" },
      "allow",
    ],
  ])("names no rename for %s", async (_label, template, base, head, member) => {
    const write = (names: Readonly<Record<string, string>>): string =>
      Object.entries(names).reduce((text, [slot, name]) => text.replaceAll(slot, name), template)
    const diff = await diffOfEdit(workspace, "src/store.ts", write(base), write(head))
    expect(logicChanges(diff)).toEqual({ [member]: [] })
  })
})

function logicChanges(diff: DiffResult): Record<string, readonly LogicRename[] | undefined> {
  return Object.fromEntries(
    diff.symbols.flatMap((change) =>
      "delta" in change && change.delta.logicChanged
        ? [[change.after.name, change.delta.logicRenames]]
        : [],
    ),
  )
}
