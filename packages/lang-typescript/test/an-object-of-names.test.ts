import { describe, expect, it } from "vitest"
import { symbolOf } from "./fixtures/ctx"

const API = "ts:src/a.ts#api"
const MODULE = "ts:src/a.ts#<module>"

describe("an object says what name it gives each member", () => {
  it.each<[string, string, string, Record<string, string>]>([
    [
      "a `const`'s, by shorthand, name and member path",
      'export const api = { create, "drop": remove, find: users.findById, get: users["get"] }',
      API,
      { create: "create", drop: "remove", find: "users.findById", get: "users.get" },
    ],
    [
      "an object in it, by its path",
      "const api = { users: { create, by: { id: users.findById } }, version: 1 }",
      API,
      { "users.create": "create", "users.by.id": "users.findById" },
    ],
    ["a frozen one", "export const api = Object.freeze({ create })", API, { create: "create" }],
    [
      "one put together of several, by the last",
      "const api = Object.assign({ create, find }, { find: search, create() {} })",
      API,
      { find: "search" },
    ],
    [
      "a default export's",
      "export default { create }",
      "ts:src/a.ts#<default>",
      { create: "create" },
    ],
    [
      "a CommonJS module's, the last it is given",
      "module.exports = { create }\nmodule.exports = { find, create: null }",
      MODULE,
      { find: "find" },
    ],
  ])("%s", async (_label, source, id, valueMembers) => {
    expect((await symbolOf(source, id)).valueMembers).toEqual(valueMembers)
  })

  it.each([
    ["an object of data and functions", "const api = { limit: 1, run() {}, load: () => 1 }", API],
    ["any other value", "const api = make({ create })", API],
    [
      "one a namespace declares",
      "namespace N { const create = 1; export const api = { create } }",
      "ts:src/a.ts#N.api",
    ],
    ["a module that exports no object", "module.exports = make()\nrun({ create })", MODULE],
  ])("and nothing of %s", async (_label, source, id) => {
    expect(await symbolOf(source, id)).not.toHaveProperty("valueMembers")
  })
})
