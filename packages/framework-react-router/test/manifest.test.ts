import { describe, expect, it } from "vitest"
import { frameworkReactRouterManifest, ROUTE_EXPORTS } from "../src/index"

describe("frameworkReactRouterManifest", () => {
  it("declares the react-router and remix frameworks, owning the framework:react-router prefixes and no effects", () => {
    expect(frameworkReactRouterManifest).toMatchObject({
      name: "framework-react-router",
      type: "framework",
      provides: {
        effects: [],
        effectPrefixes: [],
        extKindPrefixes: ["framework:react-router"],
        derivedByPrefixes: ["framework:react-router"],
        frameworks: ["react-router", "remix"],
      },
    })
  })

  it("declares an extKind for each role a route module export plays, a const for the middleware arrays, and one for the route config", () => {
    const roles = [...new Set(ROUTE_EXPORTS.values())]
    expect(frameworkReactRouterManifest.provides.extKinds.map((e) => [e.id, e.baseKind])).toEqual([
      ...roles.map((role) => [
        `framework:react-router:${role}`,
        role.endsWith("middleware") ? "const" : "function",
      ]),
      ["framework:react-router:routes", "const"],
    ])
  })
})
