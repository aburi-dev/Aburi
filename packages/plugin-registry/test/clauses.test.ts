import type { ObjectOutline } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { argumentClauses, requestClauses } from "../src/clauses"

const object = (
  members: ObjectOutline["members"],
  extra: Pick<ObjectOutline, "open"> = {},
): ObjectOutline => ({ members, ...extra })

const handed = (outline: ObjectOutline) => ({
  argumentCount: 1,
  literalArgs: [null],
  outlineArgs: [outline],
})

describe("argumentClauses", () => {
  it.each<[string, ObjectOutline, string[]]>([
    [
      "the path to each key that holds a value",
      object({ where: object({ id: null, org: object({ slug: null }) }), take: null }),
      ["where.id", "where.org.slug", "take"],
    ],
    [
      "each path an array's objects hold, once",
      object({ where: object({ OR: [object({ a: null }), object({ a: null, b: null })] }) }),
      ["where.OR.a", "where.OR.b"],
    ],
    [
      "an open end for what a spread, a computed key or an element that is no object can add",
      object({
        where: object({ id: null }, { open: true }),
        data: [object({ a: null }), null],
      }),
      ["where.*", "where.id", "data.a", "data.*"],
    ],
    [
      "nothing for an object right under the argument that holds none",
      object({ where: object({}) }),
      [],
    ],
    [
      "a filter further down that holds none",
      object({ where: object({ posts: object({ some: object({}) }) }) }),
      ["where.posts.some"],
    ],
    [
      "a key whose text could read as part of a path, quoted",
      object({ data: object({ "a.b": null, "*": null, "x-y": null }) }),
      ['data."a.b"', 'data."*"', "data.x-y"],
    ],
  ])("names %s", (_label, outline, clauses) => {
    expect(argumentClauses(handed(outline), 0)).toEqual(clauses)
  })

  it("leaves out a key a boolean switches off, and marks one it takes away", () => {
    const outline = object({
      select: object({ id: true, hash: false }),
      columns: object({ id: true, hash: false }),
      where: object({ hidden: false }),
    })
    const options = { switches: new Set(["select"]), exclusions: new Set(["columns"]) }
    expect(argumentClauses(handed(outline), 0, options)).toEqual([
      "select.id",
      "columns.id",
      "columns.!hash",
      "where.hidden",
    ])
  })

  it.each([
    ["an argument that is no object literal", { argumentCount: 1, literalArgs: [null] }, ["*"]],
    ["one the call leaves out", { argumentCount: 0, literalArgs: [] }, []],
    ["one the call hands `undefined`", { argumentCount: 1, literalArgs: ["undefined"] }, []],
  ])("reads %s", (_label, call, clauses) => {
    expect(argumentClauses(call, 0)).toEqual(clauses)
  })
})

describe("requestClauses", () => {
  it("names the headers in lower case, the query and the credentials, and no other option", () => {
    const outline = object(
      {
        method: null,
        url: null,
        body: null,
        headers: object({ Authorization: null, authorization: null, "X-Trace": null }),
        params: object({ userId: null }),
        withCredentials: true,
      },
      { open: true },
    )
    expect(requestClauses(handed(outline), 0)).toEqual([
      "*",
      "headers.authorization",
      "headers.x-trace",
      "params.userId",
      "withCredentials",
    ])
  })
})
