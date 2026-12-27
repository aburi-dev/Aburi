import {
  added,
  call,
  changed,
  decorator,
  languageId,
  movedChanged,
  removed,
  sig,
  symbolAt,
} from "@aburi/test-support"
import type { ChangedSource, Symbol as IRSymbol, LogicRename, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { changedSourceReader } from "../src"

const FIELD_RENAMED: LogicRename = { kind: "field", from: "Repo.log", to: "Repo.journal" }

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
    [
      "no comment, whether above the edit, beside it or across lines",
      ["function f() {", "  a(1) // was", "}"],
      ["function f() {", "  // why", "  /* what", "   * else */", "  a(2) // is", "}"],
      ["-2 a(1) // was", "+5 a(2) // is"],
    ],
    [
      "an argument emptied on a line of its own",
      ["function f() {", "  remove(", "    { where: { id } },", "  )", "}"],
      ["function f() {", "  remove(", "    {},", "  )", "}"],
      ["-3 { where: { id } },", "+3 {},"],
    ],
  ])("gives %s", (_, base, head, expected) => {
    expect(edited(base, head)).toEqual(expected)
  })

  it("reads a move in or out of a block as an edit where indentation is the block", () => {
    const base = ["def f(rows):", "    for row in rows:", "        save(row)", "        commit()"]
    const head = ["def f(rows):", "    for row in rows:", "        save(row)", "    commit()"]
    expect(edited(base, head, "py")).toEqual(["-4 commit()", "+4 commit()"])
  })

  it("reads a body moved to another depth as the body it was, whatever its blocks are", () => {
    const base = [
      "class Orders:",
      "    def purge(self):",
      "        self.db.delete(True)",
      "        log()",
    ]
    const head = [
      "class Shop:",
      "    class Orders:",
      "        def purge(self):",
      "            self.db.delete(False)",
      "            log()",
    ]
    const purge = (start: number, end: number) => ({
      ...spanning("src/a.py", "purge", start, end),
      language: languageId("py"),
    })
    const pair = changed(purge(2, 4), { syntaxChanged: true }, purge(3, 5))
    expect(linesOf(sourceOf(pair, base, head))).toEqual([
      "-3 self.db.delete(True)",
      "+4 self.db.delete(False)",
    ])
  })

  it("leaves out the lines a rename its entry names accounts for", () => {
    const taking = (name: string) => ({
      ...spanning("src/a.ts", "f", 1, 4),
      signature: sig({ inputs: [{ name, type: "string" }] }),
    })
    const pair = changed(
      taking("orderId"),
      { syntaxChanged: true, logicChanged: true, logicRenames: [FIELD_RENAMED] },
      taking("id"),
    )
    const source = sourceOf(
      pair,
      ["f(orderId: string) {", "  audit(orderId, this.log.at)", "  remove({ id: orderId })", "}"],
      ["f(id: string) {", "  audit(id, this.journal.at)", "  remove({})", "}"],
    )
    expect(linesOf(source)).toEqual(["-3 remove({ id: orderId })", "+3 remove({})"])
  })

  it("leaves out the lines a renamed method's calls account for, and no other method's", () => {
    const calling = (name: string) => ({
      ...spanning("src/a.ts", "f", 1, 4),
      calls: [call({ target: `repo.${name}`, resolved: `ts:src/repo.ts#Repo.${name}` })],
    })
    const pair = changed(
      calling("find"),
      {
        syntaxChanged: true,
        logicChanged: true,
        logicRenames: [{ kind: "symbol", from: "Repo.find", to: "Repo.load" }],
      },
      calling("load"),
    )
    const source = sourceOf(
      pair,
      ["f(repo: Repo) {", "  audit(repo.find(1))", "  this.find = 1", "}"],
      ["f(repo: Repo) {", "  audit(repo.load(1))", "  this.load = 1", "}"],
    )
    expect(linesOf(source)).toEqual(["-3 this.find = 1", "+3 this.load = 1"])
  })

  it.each(["\r", "\r\n", "\n"])("counts the lines %j ends as the scan does", (lineBreak) => {
    const text = (argument: number) =>
      ["// a", "// b", "function f() {", `  a(${argument})`, "}"].join(lineBreak)
    const pair = changed(spanning("src/a.ts", "f", 3, 5), { syntaxChanged: true })
    const read = changedSourceReader([pair], (revision) => text(revision === "base" ? 1 : 2))
    expect(linesOf(read(pair))).toEqual(["-4 a(1)", "+4 a(2)"])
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
    [
      "with its decorators and its comment added",
      [
        ...base.slice(0, 5),
        "  /** Loads. */",
        "  @Get(",
        '    ":id",',
        "  )",
        "  load() {",
        "    b()",
        "  }",
        "}",
      ],
      [
        added({
          ...spanning("src/repo.ts", "Repo.load", 10, 12),
          decorators: [decorator({ name: "Get", line: 7 })],
        }),
      ],
    ],
  ])("says so where a member %s is all that changed", (_, head, others) => {
    const pair = editOf(repo, { source: { ...repo.source, endLine: head.length } })
    expect(sourceOf(pair, base, head, others)).toEqual({ lines: [], membersOnly: true })
  })

  it.each<[string, string[], string[], string[]]>([
    [
      "its own code is indented anew",
      ["class Repo {", "  text = `", "a`", "  save() {", "    a(1)", "  }", "}"],
      ["class Repo {", "  text = `", "  a`", "  save() {", "    a(2)", "  }", "}"],
      [],
    ],
    [
      "its own edit is on the line a member starts on",
      ["class Repo { retries = 1; save() {", "    a(1)", "  }", "}"],
      ["class Repo { retries = 3; save() {", "    a(2)", "  }", "}"],
      ["-1 class Repo { retries = 1; save() {", "+1 class Repo { retries = 3; save() {"],
    ],
  ])("does not say so where %s beside a member's edit", (_, was, now, lines) => {
    const start = was.findIndex((line) => line.includes("save()")) + 1
    const owner = editOf(spanning("src/repo.ts", "Repo", 1, was.length))
    const member = editOf(spanning("src/repo.ts", "Repo.save", start, was.length - 1))
    const source = sourceOf(owner, was, now, [member])
    expect(source?.membersOnly).toBe(false)
    expect(linesOf(source)).toEqual(lines)
  })
})
