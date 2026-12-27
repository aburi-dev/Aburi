import { describe, expect, it } from "vitest"
import { type ReadingKind, substitute, tokenize } from "../src/renames/readings"

function readings(text: string, receiver?: string): string[] {
  return tokenize(text, receiver).flatMap((token) =>
    token.readings.map((reading) => `${reading}:${token.text}`),
  )
}

describe("tokenize — how each name in a rule's text is read", () => {
  it.each([
    ["a member of this", "this.items.length > 0", ["name:this", "member-of-this:items"]],
    ["a private member of this", "this.#items.size", ["name:this", "member-of-this:#items"]],
    [
      "this through optional chaining, beside a ternary on a number",
      "ready ? .5 : this?.ratio",
      ["name:ready", "name:this", "member-of-this:ratio"],
    ],
    ["a member of anything else", "user.items.length", ["name:user"]],
    ["a member of a member of this", "this.store.items", ["name:this", "member-of-this:store"]],
    ["an object's key and its value", "{ items: list }", ["name:list"]],
    ["a shorthand property", "{ id, items }", ["shorthand:id", "shorthand:items"]],
    ["a spread and a default", "{ ...rest, size = 1 }", ["name:rest", "shorthand:size"]],
    ["a call in a block", "{ check(items) }", ["name:check", "name:items"]],
    ["a name inside a string", '"items" + items', ["name:items"]],
    ["a single-quoted string", "'it\\'s items' + items", ["name:items"]],
    [
      "a template's text and its substitutions",
      `\`\${items.length} items of \${{ total }.total}\``,
      ["name:items", "shorthand:total"],
    ],
    ["a number with a fraction and an exponent", "1.5e3 * scale", ["name:scale"]],
    [
      "names in another script",
      "this.項目.length > 件数",
      ["name:this", "member-of-this:項目", "name:件数"],
    ],
    ["a template nested in a substitution", `\`\${\`\${items}s\`} left\``, ["name:items"]],
    ["a member of super", "super.items.length", ["name:super"]],
    [
      "members called",
      "this.load(id) && repo.find?.(id) && Repo::open(path)",
      [
        "name:this",
        "member-of-this:load",
        "called-member:load",
        "name:id",
        "name:repo",
        "called-member:find",
        "name:id",
        "name:Repo",
        "called-member:open",
        "name:path",
      ],
    ],
    [
      "members called with type arguments",
      "a.map<Map<K, V>>(f) + b.sum::<u32>() + c.run[int](x)",
      [
        "name:a",
        "called-member:map",
        "name:Map",
        "name:K",
        "name:V",
        "name:f",
        "name:b",
        "called-member:sum",
        "name:u32",
        "name:c",
        "called-member:run",
        "name:int",
        "name:x",
      ],
    ],
    [
      "a member compared and one indexed, neither called",
      "a.size < limit && b.items[0].id",
      ["name:a", "name:limit", "name:b"],
    ],
    ["a member named this", "user.this.items", ["name:user"]],
    ["a private name tested against an object", "#items in other", ["name:in", "name:other"]],
    ["a regular expression", "/items/.test(label)", ["called-member:test", "name:label"]],
    [
      "a regular expression after an operator, with a slash in a class and flags",
      "ready && /it[/]ems\\/x/giu.test(label)",
      ["name:ready", "called-member:test", "name:label"],
    ],
    [
      "a regular expression after a keyword",
      "typeof /items/ === kind",
      ["name:typeof", "name:kind"],
    ],
    [
      "divisions after a name, a literal, a bracket and a private name",
      "total / items / 2 / (rate) / list[0] / this.#size / scale",
      [
        "name:total",
        "name:items",
        "name:rate",
        "name:list",
        "name:this",
        "member-of-this:#size",
        "name:scale",
      ],
    ],
    ["a division after a postfix step", "count++ / items / 2", ["name:count", "name:items"]],
  ])("%s", (_label, text, expected) => {
    expect(readings(text)).toEqual(expected)
  })

  it.each([
    [
      "a value of the name the method gives it",
      "s.items.len() > this.max",
      ["name:s", "member-of-this:items", "called-member:len", "name:this"],
    ],
    ["a path from a module of that name", "s::open()", ["name:s", "called-member:open"]],
  ])("reads the members of %s", (_label, text, expected) => {
    expect(readings(text, "s")).toEqual(expected)
  })
})

describe("substitute — writing names read in a kind as their new names", () => {
  const renamed = (
    entries: ReadonlyArray<readonly [ReadingKind, string, string]>,
  ): ReadonlyMap<ReadingKind, ReadonlyMap<string, string>> => {
    const byKind = new Map<ReadingKind, Map<string, string>>()
    for (const [kind, from, to] of entries) {
      const names = byKind.get(kind) ?? new Map<string, string>()
      names.set(from, to)
      byKind.set(kind, names)
    }
    return byKind
  }

  it.each([
    [
      "a member of this, leaving the same name read otherwise",
      "this.items.length + items + user.items",
      [["member-of-this", "items", "cats"]] as const,
      "this.cats.length + items + user.items",
    ],
    [
      "a name, leaving a key and a string",
      '{ count: count(list) } + "count"',
      [["name", "count", "total"]] as const,
      '{ count: total(list) } + "count"',
    ],
    [
      "a name, leaving a regular expression that spells it",
      "/items/.test(items) && items / 2 > 1",
      [["name", "items", "cats"]] as const,
      "/items/.test(cats) && cats / 2 > 1",
    ],
    [
      "a called member, leaving the same name read without a call",
      "repo.find(id) ?? this.find(id) ?? repo.find",
      [["called-member", "find", "load"]] as const,
      "repo.load(id) ?? this.load(id) ?? repo.find",
    ],
    [
      "two kinds at once",
      "this.list.filter((x) => list.includes(x))",
      [
        ["member-of-this", "list", "items"],
        ["name", "list", "known"],
      ] as const,
      "this.items.filter((x) => known.includes(x))",
    ],
  ])("%s", (_label, text, entries, expected) => {
    expect(substitute(text, tokenize(text), renamed(entries))).toBe(expected)
  })
})
