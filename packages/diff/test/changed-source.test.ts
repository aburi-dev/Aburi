import { added, changed, languageId, movedChanged, removed, symbolAt } from "@aburi/test-support"
import type { ChangedSource, Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { changedSourceReader } from "../src"

type Pair = ReturnType<typeof changed> | ReturnType<typeof movedChanged>

/** `symbolAt` over the lines `start` to `end`. */
function spanning(file: string, name: string, start: number, end: number): IRSymbol {
  const symbol = symbolAt(file, name, start)
  return { ...symbol, source: { ...symbol.source, endLine: end } }
}

/** What the reader says of `pair`, each side's file being the lines given. */
function sourceOf(
  pair: Pair,
  base: readonly string[],
  head: readonly string[],
  others: readonly SymbolChange[] = [],
): ChangedSource | null {
  const texts: Record<string, string> = {
    [`base:${pair.before.source.file}`]: base.join("\n"),
    [`head:${pair.after.source.file}`]: head.join("\n"),
  }
  const read = changedSourceReader(
    [pair, ...others],
    (revision, file) => texts[`${revision}:${file}`] ?? null,
  )
  return read(pair)
}

/** `-2 text` for a line of the base, `+2 text` for one of the head. */
function linesOf(source: ChangedSource | null): string[] {
  return (source?.lines ?? []).map(
    ({ revision, line, text }) => `${revision === "base" ? "-" : "+"}${line} ${text.trim()}`,
  )
}

/** A function spanning the whole of each side. */
function edited(base: readonly string[], head: readonly string[], language = "ts"): string[] {
  const whole = (lines: readonly string[]) => ({
    ...spanning("src/a.ts", "f", 1, lines.length),
    language: languageId(language),
  })
  return linesOf(sourceOf(changed(whole(base), { syntaxChanged: true }, whole(head)), base, head))
}

describe("changedSourceReader — the lines of one Symbol", () => {
  it.each<[string, string[], string[], string[]]>([
    [
      "a line dropped",
      ["function f() {", "  await requireUser()", "  return load()", "}"],
      ["function f() {", "  return load()", "}"],
      ["-2 await requireUser()"],
    ],
    [
      "a line written another way, its base above its head",
      ["function f() {", "  remove({ where: { id } })", "}"],
      ["function f() {", "  remove({})", "}"],
      ["-2 remove({ where: { id } })", "+2 remove({})"],
    ],
    [
      "each place on its own, in order",
      ["function f() {", "  a(1)", "  b()", "  c(1)", "}"],
      ["function f() {", "  a(2)", "  b()", "  c(2)", "}"],
      ["-2 a(1)", "+2 a(2)", "-4 c(1)", "+4 c(2)"],
    ],
    [
      "what a new block wraps only by its own lines",
      ["function f() {", "  send()", "}"],
      ["function f() {", "  retry(() => {", "    send()", "  })", "}"],
      ["+2 retry(() => {"],
    ],
    [
      "a bracket where nothing else differs",
      ["function f() {", "  a", "  (b)", "}"],
      ["function f() {", "  a", "  ;", "  (b)", "}"],
      ["+3 ;"],
    ],
    [
      "no blank line",
      ["function f() {", "  a(1)", "}"],
      ["function f() {", "", "  a(2)", "}"],
      ["-2 a(1)", "+3 a(2)"],
    ],
  ])("gives %s", (_, base, head, expected) => {
    expect(edited(base, head)).toEqual(expected)
  })

  it("reads a move in or out of a block as an edit where indentation is the block", () => {
    const base = ["def f(rows):", "    for row in rows:", "        save(row)", "        commit()"]
    const head = ["def f(rows):", "    for row in rows:", "        save(row)", "    commit()"]
    expect(edited(base, head, "py")).toEqual(["-4 commit()", "+4 commit()"])
  })

  it("reads only the lines the Symbol spans, in the file each side holds it in", () => {
    const pair = movedChanged(spanning("src/a.ts", "f", 2, 4), spanning("src/b.ts", "f", 1, 3), {
      syntaxChanged: true,
    })
    const source = sourceOf(
      pair,
      ["const base = 1", "function f() {", "  a(1)", "}"],
      ["function f() {", "  a(2)", "}", "const head = 1"],
    )
    expect(linesOf(source)).toEqual(["-3 a(1)", "+2 a(2)"])
  })

  it("is null where the text of either side is not at hand", () => {
    const f = spanning("src/a.ts", "f", 1, 3)
    const pair = changed(f, { syntaxChanged: true })
    const read = changedSourceReader([pair], (revision) => (revision === "base" ? "a" : null))
    expect(read(pair)).toBeNull()
  })
})

describe("changedSourceReader — an owner and the members listed on their own", () => {
  const base = ["class Repo {", "  retries = 1", "  save() {", "    a(1)", "  }", "}"]
  const repo = spanning("src/repo.ts", "Repo", 1, 6)
  const save = spanning("src/repo.ts", "Repo.save", 3, 5)
  const editOf = (symbol: IRSymbol, after: Partial<IRSymbol> = {}) =>
    changed(symbol, { syntaxChanged: true }, after)

  it("leaves a member's lines to the member's entry", () => {
    const head = ["class Repo {", "  retries = 3", "  save() {", "    a(2)", "  }", "}"]
    expect(linesOf(sourceOf(editOf(repo), base, head, [editOf(save)]))).toEqual([
      "-2 retries = 1",
      "+2 retries = 3",
    ])
    expect(linesOf(sourceOf(editOf(save), base, head, [editOf(repo)]))).toEqual([
      "-4 a(1)",
      "+4 a(2)",
    ])
  })

  it.each<[string, string[], SymbolChange[]]>([
    [
      "edited",
      ["class Repo {", "  retries = 1", "  save() {", "    a(2)", "  }", "}"],
      [editOf(save)],
    ],
    ["removed", ["class Repo {", "  retries = 1", "}"], [removed(save)]],
    [
      "added",
      [...base.slice(0, 5), "  load() {", "    b()", "  }", "}"],
      [added(spanning("src/repo.ts", "Repo.load", 6, 8))],
    ],
  ])("says so where a member %s is all that changed", (_, head, others) => {
    const pair = editOf(repo, { source: { ...repo.source, endLine: head.length } })
    expect(sourceOf(pair, base, head, others)).toEqual({ lines: [], membersOnly: true })
  })
})
