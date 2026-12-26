import type { AccessCandidate } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

const bodyOf = (source: string, qname: string) => walkOf(source, `ts:src/a.ts#${qname}`)

const spelled = (accesses: readonly AccessCandidate[] = []) =>
  accesses.map(({ target, access, unboundHead }) =>
    [access, target, ...(unboundHead === true ? [] : ["bound"])].join(" "),
  )

async function accessesIn(statement: string, header = ""): Promise<string[]> {
  const body = await bodyOf(`${header}\nexport function f(x) {\n  ${statement}\n}`, "f")
  return spelled(body.accesses)
}

describe("the members of the platform a body reads and writes", () => {
  it.each([
    ["a member read", "use(process.env.PORT)", ["read process.env.PORT"]],
    ["a quoted member", 'use(process.env["PORT"])', ["read process.env.PORT"]],
    ["a member it does not spell", "use(process.env[x])", ["read process.env.<computed>"]],
    [
      "what a call is made on, and not the member called",
      "return process.env.HOST!.trim()",
      ["read process.env.HOST"],
    ],
    [
      "each link of an optional chain, once",
      "use(process.env?.HOST?.length)",
      ["read process.env.HOST.length"],
    ],
    ["the object handed on whole", "use(process.env)", ["read process.env"]],
    ["one behind an assertion", "use((process.env as Env).PORT!)", ["read process.env.PORT"]],
    [
      "one off the global object",
      "use(globalThis.process.env.PORT)",
      ["read globalThis.process.env.PORT"],
    ],
    [
      "one off import.meta",
      "use(import.meta.env.VITE_API)",
      ["read import.meta.env.VITE_API bound"],
    ],
    ["a value only returned", "return process.env.PORT", ["read process.env.PORT"]],
    ["one a throw holds", "throw new Error(process.env.PORT)", ["read process.env.PORT"]],
    ["one a condition holds", "if (!process.env.PORT) return 1", ["read process.env.PORT"]],
    [
      "the properties a pattern takes",
      'const { PORT, HOST: host = "x", "A-B": ab, [x]: c } = process.env',
      ["read process.env.PORT", "read process.env.HOST", "read process.env.<computed>"],
    ],
    [
      "a property of a pattern no segment of a target can spell",
      'const { "./foo": a, "": b, "A.B": c } = process.env',
      ["read process.env.<computed>"],
    ],
    [
      "the rest of a pattern as the object whole",
      "const { PORT, ...rest } = process.env as Env",
      ["read process.env.PORT", "read process.env"],
    ],
    [
      "what a pattern takes further in",
      'const { env: { PORT, HOST = "x", ...rest }, pid } = process',
      ["read process.env.PORT", "read process.env.HOST", "read process.env", "read process.pid"],
    ],
    [
      "one assigned",
      'process.env.PORT = "1"; process.env.HOST ??= "x"',
      ["write process.env.PORT", "write process.env.HOST"],
    ],
    [
      "each a pattern assigns",
      "({ a: process.env.A, ...process.env.B } = x); [process.env.C, [process.env.D = 1]] = x",
      ["write process.env.A", "write process.env.B", "write process.env.C", "write process.env.D"],
    ],
    [
      "one a loop assigns on every turn",
      "for (process.env.A of x) {} for ([process.env.B] of x) {}",
      ["write process.env.A", "write process.env.B"],
    ],
    [
      "what a pattern reads on its way",
      "[x.a = process.env.A] = x; ({ [process.env.B]: x.b } = x); x.c = [process.env.C]",
      ["read process.env.A", "read process.env.B", "read process.env.C"],
    ],
    ["what a loop goes over", "for (x.a of process.env.LIST) {}", ["read process.env.LIST"]],
    ["one deleted", "delete process.env.PORT", ["write process.env.PORT"]],
    [
      "one copied onto, and one copied",
      "Object.assign(process.env, x); Object.assign(x, process.env)",
      ["write process.env", "read process.env"],
    ],
  ])("reads %s", async (_label, statement, accesses) => {
    expect(await accessesIn(statement)).toEqual(accesses)
  })

  it.each([
    ["a member called", "process.exit(1)"],
    ["a name alone", "use(process)"],
    ["one a call gives back", "use(load().env.PORT)"],
    ["one a parameter holds", "use(x.env.PORT)"],
    ["one a local holds", "const process = x; use(process.env.PORT)"],
    ["a type", "let y: typeof process.env"],
    ["one a pattern takes off a local", "const { env } = x"],
    ["one read off a construction", "use(new Env().PORT)"],
  ])("leaves out %s", async (_label, statement) => {
    expect(await accessesIn(statement)).toEqual([])
  })

  it.each([
    ["a named import", 'import { env } from "node:process"', "use(env.PORT)", "env.PORT"],
    ["a default import", 'import proc from "process"', "use(proc.env.PORT)", "proc.env.PORT"],
    ["a namespace import", 'import * as p from "node:process"', "use(p.env.PORT)", "p.env.PORT"],
    ["a require", 'const { env } = require("node:process")', "use(env.PORT)", "env.PORT"],
  ])("reads one through %s of the runtime's module", async (_label, header, statement, target) => {
    expect(await accessesIn(statement, header)).toEqual([`read ${target} bound`])
  })

  it("leaves out one through an import of any other module", async () => {
    expect(await accessesIn("use(env.PORT)", 'import { env } from "./env"')).toEqual([])
  })

  it.each([
    ["a function's parameter default", "export function f(port = process.env.PORT) {}", "f"],
    ["a concise arrow", "export const f = () => process.env.PORT", "f"],
    ["a constant", "export const f = process.env.PORT", "f"],
    ["a constant object", "export const f = { port: process.env.PORT, n: 1 }", "f"],
    ["an array of data", "export const f = [process.env.PORT]", "f"],
    ["a destructured binding", "export const { HOST, PORT: f } = process.env", "f"],
    ["a class field", "export class C { port = process.env.PORT }", "C"],
    ["a callback", "export function f(xs) { return xs.map(() => process.env.PORT) }", "f"],
  ])("gives the Symbol %s belongs to what it reads", async (_label, source, name) => {
    expect(spelled((await bodyOf(source, name)).accesses)).toEqual(["read process.env.PORT"])
  })
})
