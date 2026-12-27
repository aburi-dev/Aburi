import { describe, expect, it } from "vitest"
import {
  type Ahead,
  aheadOfRoutes,
  aheadUnder,
  joinAhead,
  NOTHING_AHEAD,
  roleClassification,
  spelledPath,
} from "../src/index"

const AUTH: Ahead = { names: ["auth"], calls: [{ target: "auth", line: 3 }] }

describe("a path as the middleware of a route spells it", () => {
  it.each([
    ["/users/{id}", "/users/{id}"],
    ["/", "/"],
    ["*/users", "<computed>"],
    [null, "<computed>"],
  ])("spells %s as %s", (path, spelled) => {
    expect(spelledPath(path)).toBe(spelled)
  })
})

describe("what runs ahead of several routes at once", () => {
  it("names what it runs ahead of before each", () => {
    expect(aheadUnder({ names: ["auth", "log"], calls: [] }, "/api").names).toEqual([
      '"use /api" auth',
      '"use /api" log',
    ])
    expect(aheadOfRoutes(AUTH, ["GET", "*"], "/users").names).toEqual([
      '"get /users" auth',
      '"all /users" auth',
    ])
  })

  it("marks a route nothing runs ahead of, and no router", () => {
    expect(aheadOfRoutes(NOTHING_AHEAD, ["POST"], "/login").names).toEqual(['"post /login"'])
    expect(aheadUnder(NOTHING_AHEAD, "/api").names).toEqual([])
  })
})

describe("a classification by role", () => {
  it("says each piece of evidence once, and each call once for the line it is written on", () => {
    const later = { target: "auth", line: 4 }
    expect(
      roleClassification({
        extKind: "framework:gin:registrar",
        evidence: ["r.GET", "r.GET", "r.POST"],
        confidence: "high",
        ahead: joinAhead([AUTH, AUTH, { names: [], calls: [later] }]),
      }),
    ).toEqual({
      extKind: "framework:gin:registrar",
      derivedBy: "framework:gin:registrar:r.GET;framework:gin:registrar:r.POST",
      confidence: "high",
      middleware: ["auth", "auth"],
      calls: [{ target: "auth", line: 3 }, later],
    })
  })

  it("leaves out the middleware, the calls and the routes there are none of", () => {
    const made = { extKind: "framework:gin:handler", evidence: ["c"], confidence: "high" } as const
    expect(roleClassification(made)).toEqual({
      extKind: "framework:gin:handler",
      derivedBy: "framework:gin:handler:c",
      confidence: "high",
    })
  })
})
