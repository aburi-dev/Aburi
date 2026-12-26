import { describe, expect, it } from "vitest"
import { walkOf } from "./fixtures/ctx"

async function valuesOf(source: string, name = "S", path = "src/a.ts"): Promise<(string | null)[]> {
  const { rules } = await walkOf(source, `ts:${path}#${name}`, path)
  return rules.filter((r) => r.type === "value").map((r) => r.expr)
}

const ZOD = 'import { z } from "zod"\n'

describe("the values of a constant that holds a schema", () => {
  it.each([
    ["the calls that build it", "z.string().email()", ["z.string().email()"]],
    [
      "each entry of the object it is built from",
      "z.object({ email: z.string().email(), age: z.number().min(18) })",
      ["z.object(…)", "email: z.string().email()", "age: z.number().min(18)"],
    ],
    [
      "the entries of an object schema an entry holds",
      "z.object({ address: z.object({ zip: z.string().length(5) }).strict(), ...base.shape })",
      [
        "z.object(…)",
        "address: z.object(…).strict()",
        "...base.shape",
        "zip: z.string().length(5)",
      ],
    ],
    [
      "a schema handed to another in the text of that one",
      "z.object({ tags: z.array(z.string().min(1)).max(5) })",
      ["z.object(…)", "tags: z.array(z.string().min(1)).max(5)"],
    ],
    [
      "the options of a check in its text",
      'z.string({ message: "a name" }).regex(/^[a-z]+$/, { message: "lower case" })',
      ['z.string({ message: "a name" }).regex(/^[a-z]+$/, { message: "lower case" })'],
    ],
    [
      "a check written as a function, with the call its statements return",
      "z.object({ a: z.string().refine((v) => v !== root), b: z.string().refine((v) => { return ok(v) }) })",
      [
        "z.object(…)",
        "a: z.string().refine((v) => v !== root)",
        "b: z.string().refine((v) => …)",
        "ok(v)",
      ],
    ],
    [
      "a schema past a comment",
      "z.object({ /* why */ a: z.string() })",
      ["z.object(…)", "a: z.string()"],
    ],
    [
      "each member of a union",
      'z.union([z.object({ a: z.string() }), z.object({ b: z.literal("x") })])',
      ["z.union([z.object(…), z.object(…)])", "a: z.string()", 'b: z.literal("x")'],
    ],
    [
      "the schemas an object of settings holds, and nothing beside them",
      "createEnv({ server: { PORT: z.coerce.number().default(3000) }, runtimeEnv: process.env })",
      ["PORT: z.coerce.number().default(3000)"],
    ],
    [
      "the schemas a chain of another library's calls is handed",
      "router({ byId: proc.input(z.object({ id: z.string().uuid() })).query(({ input }) => load(input.id)) })",
      ["z.object(…)", "id: z.string().uuid()"],
    ],
    ["a schema's elements in an array", "[z.string(), z.number()]", ["z.string()", "z.number()"]],
    [
      "a schema a function gives back",
      "z.lazy(() => z.object({ role: z.string() }).strict())",
      ["z.lazy(() => z.object(…).strict())", "role: z.string()"],
    ],
    [
      "a check that is one call",
      "z.string().refine((v) => /[0-9]/.test(v))",
      ["z.string().refine((v) => /[0-9]/.test(v))"],
    ],
    [
      "a schema a getter gives back",
      "z.object({ get children() { return z.array(S).max(5) } })",
      ["z.object(…)", "get children() …", "z.array(S).max(5)"],
    ],
    [
      "an object an entry holds, by its key and then by its entries",
      'z.object({ consent: { terms: z.literal("true") } })',
      ["z.object(…)", "consent: …", 'terms: z.literal("true")'],
    ],
  ])("reads %s", async (_label, value, expected) => {
    expect((await valuesOf(`${ZOD}export const S = ${value}`)).sort()).toEqual(expected.sort())
  })

  const LONG = "as long as a message gets that says what to do".repeat(2)

  it.each([
    [
      "a chain, call by call",
      `z.object({ code: z.string().min(8, "${LONG}").max(72).strict() })`,
      [
        "z.object(…)",
        "code: z.string()",
        `code: ….min(8, "${LONG}")`,
        "code: ….max(72)",
        "code: ….strict()",
      ],
    ],
    [
      "a call, by what it is handed",
      `z.enum(["${LONG}", "${LONG}!", "user"])`,
      ["z.enum(…)", `"${LONG}"`, `"${LONG}!"`, '"user"'],
    ],
    [
      "a call of a chain, by what it is handed",
      `Base.omit({ first: true, second: "${LONG}", third: "${LONG}" }).strict()`,
      ["Base.omit(…)", "first: true", `second: "${LONG}"`, `third: "${LONG}"`, "….strict()"],
    ],
    [
      "the checks a call is handed, each as one is",
      `z.pipe(z.string("${LONG}"), z.min(1, "${LONG}"))`,
      ["z.pipe(…)", `z.string("${LONG}")`, `z.min(1, "${LONG}")`],
    ],
    [
      "a list an entry holds",
      `z.object({ of: ["${LONG}", "${LONG}!"] })`,
      ["z.object(…)", "of: …", `"${LONG}"`, `"${LONG}!"`],
    ],
    [
      "calls that are no chain, each after the text around them",
      `z.object({ a: strict ? z.string("${LONG}") : z.any("${LONG}") })`,
      ["z.object(…)", "a: strict ? … : …", `z.string("${LONG}")`, `z.any("${LONG}")`],
    ],
    [
      "the type arguments of a call",
      `z.custom<Id>((v) => is(v, "${LONG}"), "${LONG}")`,
      ["z.custom<Id>(…)", `(v) => is(v, "${LONG}")`, `"${LONG}"`],
    ],
  ])("states past the length of one rule %s", async (_label, value, expected) => {
    const source = `${ZOD}const Base = z.object({})\nexport const S = ${value}`
    expect((await valuesOf(source)).sort()).toEqual(expected.sort())
  })

  it("places a call of a long chain on its own line", async () => {
    const { rules } = await walkOf(
      `${ZOD}export const S = z\n  .string("${LONG}")\n  .min(8, "${LONG}")\n  .max(72)`,
      "ts:src/a.ts#S",
    )

    expect(rules.map((rule) => [rule.expr, rule.line])).toEqual([
      [`z.string("${LONG}")`, 2],
      [`….min(8, "${LONG}")`, 4],
      ["….max(72)", 5],
    ])
  })

  it("reads the check a constant hands a schema once, as the rule its body gives", async () => {
    const { rules } = await walkOf(
      `${ZOD}export const S = z.string().refine((v) => v !== root, { message: "root" })`,
      "ts:src/a.ts#S",
    )

    expect(rules.map((r) => [r.type, r.expr])).toEqual([
      ["return", "v !== root"],
      ["value", 'z.string().refine((v) => …, { message: "root" })'],
    ])
  })

  it.each([
    ["a default import", 'import z from "zod"', "z.string()"],
    ["a namespace import", 'import * as v from "valibot"', "v.pipe(v.string(), v.minLength(3))"],
    ["a function the module exports", 'import { type } from "arktype"', 'type("string > 0")'],
    ["an alias", 'import { z as schema } from "zod/v4"', "schema.string()"],
    ["a `require`", 'const Joi = require("joi")', "Joi.string().min(3)"],
    ["a name taken from a `require`", 'const { z } = require("zod")', "z.string()"],
    ["a constant that holds one", `${ZOD}const Base = z.object({})`, "Base.partial()"],
    [
      "a constant a library's function creates one for",
      'import { createInsertSchema } from "drizzle-zod"\nconst Base = createInsertSchema(users)',
      "Base.partial()",
    ],
    [
      "the one export of a module that builds them",
      'import { z } from "@hono/zod-openapi"',
      "z.string()",
    ],
    [
      "that export under another name of a `require`",
      'const { z: schema } = require("@hono/zod-openapi")',
      "schema.string()",
    ],
    [
      "that export read off the module",
      'import * as openapi from "@hono/zod-openapi"',
      "openapi.z.string()",
    ],
  ])("knows a library's schema through %s", async (_label, head, value) => {
    expect(await valuesOf(`${head}\nexport const S = ${value}`)).toEqual([value])
  })

  it.each([
    [
      "a schema read, which holds data",
      `${ZOD}const env = z.object({}).parse(raw)`,
      "env.PORT.trim()",
    ],
    ["another module's name", 'import { z } from "./z"', "z.string()"],
    ["a name nothing binds", "", "z.string()"],
    ["a constant a function of the value builds", ZOD, "lazily(() => z.string())"],
    [
      "a schema created from data, which holds it",
      'import { create, object } from "superstruct"\nconst env = create(raw, object({}))',
      "env.PORT.trim()",
    ],
    ["constants made of each other", "const a = b.c()\nconst b = a.c()", "a.d()"],
  ])("reads none for %s", async (_label, head, value) => {
    expect(await valuesOf(`${head}\nexport const S = ${value}`)).toEqual([])
  })

  it.each([
    ["an import", 'import { createRoute, z } from "@hono/zod-openapi"'],
    ["a `require`", 'const { createRoute, z } = require("@hono/zod-openapi")'],
  ])("reads no more than the schemas a route made through %s is handed", async (_label, head) => {
    const route = 'createRoute({ path: "/u", params: z.object({ id: z.string() }) })'

    expect(await valuesOf(`${head}\nexport const S = ${route}`)).toEqual([
      "params: z.object(…)",
      "id: z.string()",
    ])
  })

  it("reads an entry of an object a constant holds", async () => {
    const source = `${ZOD}export const S = { user: z.object({ name: z.string() }), max: 3 }`

    expect(await valuesOf(source)).toEqual(["user: z.object(…)", "name: z.string()", "max: 3"])
  })
})
