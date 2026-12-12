import { describe, expect, it } from "vitest"
import { parseRoute, type Route, routeHash } from "../../src/viewer/route"

describe("routes", () => {
  it.each<Route>([
    { view: "components" },
    { view: "component", index: 3 },
    { view: "unassigned" },
    { view: "symbol", id: "ts:src/a b.ts#Orders.place/#x" },
    { view: "changes" },
    { view: "changes", slice: "S1/2" },
  ])("reads back %o from its fragment", (route) => {
    expect(parseRoute(routeHash(route))).toEqual(route)
  })

  it.each([
    ["", "an empty fragment"],
    ["#/component/01", "a Component number with a leading zero"],
    ["#/component/x", "a Component number that is no number"],
    ["#/symbol/", "a Symbol with no id"],
    ["#/symbol/%E0%A4%A", "an id that does not decode"],
    ["#/unassigned/1", "a view that takes no argument, given one"],
    ["#/elsewhere", "a view there is none of"],
  ])("shows the Component graph for %j, %s", (hash) => {
    expect(parseRoute(hash)).toEqual({ view: "components" })
  })
})
