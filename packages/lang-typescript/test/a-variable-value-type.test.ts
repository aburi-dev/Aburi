import { describe, expect, it } from "vitest"
import { symbolOf } from "./fixtures/ctx"

const MANAGER = "ts:src/a.ts#manager"

describe("a variable names the type its value is declared with", () => {
  it.each([
    [
      "a `const` constructed from a class",
      "export const manager = new Manager()",
      MANAGER,
      "Manager",
    ],
    [
      "a `const` constructed from a namespace's generic class",
      'import * as ns from "./manager"\nexport const manager = new ns.Manager<Payload>()',
      MANAGER,
      "ns.Manager",
    ],
    ["a `const` the module keeps to itself", "const manager = new Manager()", MANAGER, "Manager"],
    [
      "an annotated `let` that may be `null`",
      "export let manager: Manager | null = null",
      MANAGER,
      "Manager",
    ],
    ["an ambient `const`", "export declare const manager: Manager", MANAGER, "Manager"],
    [
      "a namespace's `const` constructed from a class the module declares",
      "class Manager {}\nexport namespace N {\n  export const manager = new Manager()\n}",
      "ts:src/a.ts#N.manager",
      "Manager",
    ],
  ])("as the module binds it, for %s", async (_label, source, id, type) => {
    expect((await symbolOf(source, id)).valueType).toBe(type)
  })

  it.each([
    [
      "a `let` constructed from a class, which can be assigned another",
      "export let manager = new Manager()",
      MANAGER,
    ],
    ["a `const` holding a call's result", "export const manager = make()", MANAGER],
    ["a union of two types", "export const manager: Manager | Other = make()", MANAGER],
    [
      "a class the namespace declares",
      "export namespace N {\n  class Manager {}\n  export const manager = new Manager()\n}",
      "ts:src/a.ts#N.manager",
    ],
  ])("is absent for %s", async (_label, source, id) => {
    expect(await symbolOf(source, id)).not.toHaveProperty("valueType")
  })
})

describe("a variable names the call its value is the result of", () => {
  it.each([
    [
      "a `const` holding a call's result",
      'import axios from "axios"\nexport const api = axios.create({ baseURL: "/v1" })',
      "ts:src/a.ts#api",
      { target: "axios.create", line: 2 },
    ],
    [
      "a chained call, as its target spells it",
      "const repo = source.manager.getRepository(User)",
      "ts:src/a.ts#repo",
      { target: "source.manager.getRepository", line: 1 },
    ],
    [
      "a namespace's `const`",
      "export namespace N {\n  export const api = create()\n}",
      "ts:src/a.ts#N.api",
      { target: "create", line: 2 },
    ],
    [
      "a module's default export",
      'import axios from "axios"\nexport default axios.create()',
      "ts:src/a.ts#<default>",
      { target: "axios.create", line: 2 },
    ],
  ])("for %s", async (_label, source, id, valueCall) => {
    expect((await symbolOf(source, id)).valueCall).toEqual(valueCall)
  })

  it.each([
    ["an annotated `const`", "export const api: Api = make()"],
    ["a `let`", "export let api = make()"],
    ["an awaited call", "export const api = await make()"],
    ["a construction", "export const api = new Api()"],
    ["a name", "export const api = make"],
  ])("is absent for %s", async (_label, source) => {
    expect(await symbolOf(source, "ts:src/a.ts#api")).not.toHaveProperty("valueCall")
  })
})
