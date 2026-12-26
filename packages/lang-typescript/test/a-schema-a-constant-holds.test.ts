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
      "a check written as a function, its statements left to the walk",
      "z.object({ a: z.string().refine((v) => v !== root), b: z.string().refine((v) => { return ok(v) }) })",
      ["z.object(…)", "a: z.string().refine((v) => v !== root)", "b: z.string().refine((v) => …)"],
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
  ])("reads %s", async (_label, value, expected) => {
    expect((await valuesOf(`${ZOD}export const S = ${value}`)).sort()).toEqual(expected.sort())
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
    ["constants made of each other", "const a = b.c()\nconst b = a.c()", "a.d()"],
  ])("reads none for %s", async (_label, head, value) => {
    expect(await valuesOf(`${head}\nexport const S = ${value}`)).toEqual([])
  })

  it("reads an entry of an object a constant holds", async () => {
    const source = `${ZOD}export const S = { user: z.object({ name: z.string() }), max: 3 }`

    expect(await valuesOf(source)).toEqual(["user: z.object(…)", "name: z.string()", "max: 3"])
  })
})
