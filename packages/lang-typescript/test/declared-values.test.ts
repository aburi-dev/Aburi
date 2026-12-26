import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

async function valuesOf(source: string, name: string): Promise<(string | null)[]> {
  const { rules } = await walkOf(source, `ts:src/a.ts#${name}`)
  return rules.filter((r) => r.type === "value").map((r) => r.expr)
}

describe("the values a declaration holds", () => {
  it.each([
    ["an exported constant", "export const TIMEOUT_MS = 5000", "TIMEOUT_MS", ["5000"]],
    ["a constant the module keeps to itself", "const RETRIES = 3", "RETRIES", ["3"]],
    ["a module-level let", "let counter = 0", "counter", ["0"]],
    ["each declarator of a list", "export var a = 1, b = 2", "b", ["2"]],
    [
      "a `var` declared again, by either statement",
      "var X = 1\nvar X = 2, X = 3",
      "X",
      ["1", "2", "3"],
    ],
    ["a `var` that takes a function's name", "function X() {}\nvar X = 1", "X", ["1"]],
    ["an array", 'export const ROLES = ["admin", "user"]', "ROLES", ['["admin", "user"]']],
    ["a conditional", "export const pick = ok ? a : b", "pick", ["ok ? a : b"]],
    [
      "a value behind `as const`",
      "export const ROLES = roles as const",
      "ROLES",
      ["roles as const"],
    ],
    [
      "an object's entries, nested ones included, beside a member that is a Symbol of its own",
      'export const config = { retries: 3, db: { host: "x" }, ...base, run() { return a + b } }',
      "config",
      ["retries: 3", 'host: "x"', "...base"],
    ],
    [
      "an object's entries behind `as const`, past a comment",
      "export const LIMITS = {\n  // the most we take\n  max: 10,\n} as const",
      "LIMITS",
      ["max: 10"],
    ],
    [
      "an enum's members, with and without an initializer, past a comment",
      'export enum Color {\n  Red = "red",\n  // the default\n  Blue,\n}',
      "Color",
      ['Red = "red"', "Blue"],
    ],
    ["a const enum's members", "const enum Dir { Up, Down }", "Dir", ["Up", "Down"]],
    [
      "an enum's members alone, beside a namespace merged after it",
      'export enum Color { Red = "red" }\nexport namespace Color {\n  export function parse(s: string) { return s + "x" }\n  export const X = 1\n}',
      "Color",
      ['Red = "red"'],
    ],
    [
      "an enum's members, beside a namespace merged before it",
      'export namespace Color {\n  export const X = 1\n}\nexport enum Color { Red = "red" }',
      "Color",
      ['Red = "red"'],
    ],
    [
      "a constant a namespace declares",
      "export namespace Limits {\n  export const MAX = 10\n}",
      "Limits.MAX",
      ["10"],
    ],
    [
      "an object's entries, past the members that are functions or hold a call",
      "export const o = {\n  [k]() { if (a) go(); return a + b },\n  [j]: () => a - b,\n  c: await make({ n: 3 }),\n  n: 1,\n}",
      "o",
      ["n: 1"],
    ],
    [
      "the members of every declaration of a merged enum",
      "export enum Merged { A = 1 }\nexport enum Merged { B = 2 }",
      "Merged",
      ["A = 1", "B = 2"],
    ],
    [
      "a set's elements, past a comment and a function",
      'export const ADMIN = new Set<string>([\n  "owner",\n  // on trial\n  "guest",\n  () => a + b,\n  ...BASE,\n])',
      "ADMIN",
      ['"owner"', '"guest"', "...BASE"],
    ],
    [
      "a map's entries, behind `as`",
      'export const LIMITS = new Map([["editor", 10], ["owner", limitOf()]]) as Limits',
      "LIMITS",
      ['["editor", 10]'],
    ],
    ["a set's characters", 'export const VOWELS = new Set("aeiou")', "VOWELS", ['"aeiou"']],
    ["a weak set's elements", "export const seen = new WeakSet([root])", "seen", ["root"]],
    ["a weak map's entries", "export const meta = new WeakMap([[root, 1]])", "meta", ["[root, 1]"]],
    [
      "a frozen object's entries, nested and frozen ones included",
      'export const RETRY = Object.freeze({\n  attempts: 3,\n  wait: { base: 5 },\n  hosts: Object.freeze({ a: "x", b: read() }),\n  roles: new Set(["admin"]),\n  run() { return a + b },\n} as const)',
      "RETRY",
      ["attempts: 3", "base: 5", 'a: "x"', 'roles: new Set(["admin"])'],
    ],
    ["a frozen array", 'export const ROLES = Object.freeze(["a", "b"])', "ROLES", ['["a", "b"]']],
    [
      "a frozen set's elements",
      'export const ROLES = Object.freeze(new Set(["a", "b"]))',
      "ROLES",
      ['"a"', '"b"'],
    ],
    [
      "an entry of an object that holds a map or a frozen object",
      'export const config = { roles: new Map([["a", 1]]), wait: Object.freeze({ base: 5 }) }',
      "config",
      ['roles: new Map([["a", 1]])', "base: 5"],
    ],
    [
      "a constant exported by assignment on the way",
      "const TIMEOUT_MS = exports.TIMEOUT_MS = 5000",
      "TIMEOUT_MS",
      ["5000"],
    ],
    [
      "an object's entries, each once, exported by assignment on the way",
      "const config = (module.exports = { retries: 3, run() { return a + b } })",
      "config",
      ["retries: 3"],
    ],
    [
      "a set's elements, exported by assignment on the way",
      'const ROLES = exports.ROLES = new Set(["admin", "user"])',
      "ROLES",
      ['"admin"', '"user"'],
    ],
    [
      "a collection chosen by a condition",
      'export const ROLES = dev ? new Set(["a"]) : new Set(["b"])',
      "ROLES",
      ['dev ? new Set(["a"]) : new Set(["b"])'],
    ],
    [
      "a default export's",
      "export default Object.freeze({ attempts: 3 })",
      "<default>",
      ["attempts: 3"],
    ],
  ])("reads %s", async (_label, source, name, values) => {
    expect(await valuesOf(source, name)).toEqual(values)
  })

  it.each([
    ["a call", "export const client = createClient({ retries: 3 })", "client"],
    ["a call behind `as`", "export const client = createClient() as Client", "client"],
    ["a `new`", "export const cache = new Map()", "cache"],
    ["a set built from a name", "export const roles = new Set(BASE)", "roles"],
    ["a map given more than its entries", "export const m = new Map([[a, 1]], b)", "m"],
    ["a class built from an array", 'export const roles = new Roles(["a"])', "roles"],
    ["a frozen call", "export const client = Object.freeze(createClient())", "client"],
    ["an entry frozen from a name", "export const o = Object.freeze({ a: Object.freeze(B) })", "o"],
    ["a function frozen in an object", "export const o = Object.freeze({ run() {} })", "o"],
    ["a call beside a frozen object", "export const o = make(Object.freeze({ a: 1 }))", "o"],
    ["a call a member is read off", "export const db = createClient({ retries: 3 }).db", "db"],
    ["a call beside a fallback", "export const port = readPort({ fallback: 3 }) ?? 8080", "port"],
    ["an `await`", "export const ready = await connected", "ready"],
    ["an array of functions", "export const handlers = [() => a, () => b]", "handlers"],
    ["a destructured binding", "export const { host } = config", "host"],
    ["an ambient declaration", "export declare const ambient: number", "ambient"],
  ])("reads no value for %s", async (_label, source, name) => {
    expect(await valuesOf(source, name)).toEqual([])
  })

  it("reads no value inside a function's body", async () => {
    const { rules } = await walkOf(
      "export function f() {\n  const limit = 10\n  use(limit)\n}",
      "ts:src/a.ts#f",
    )

    expect(rules).toEqual([])
  })
})
