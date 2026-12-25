import {
  added,
  changed,
  headings,
  httpRoute,
  makeDiff,
  moved,
  movedChanged,
  removed,
  sectionOf,
  symbolAt,
} from "@aburi/test-support"
import type { Symbol as IRSymbol, Route, SymbolUnknown } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { projectDiff, projectDiffAnnotations, projectSymbolChanges } from "../src"
import { projectChanges } from "./fixtures"

const registration = (name: string, ...routes: Route[]): IRSymbol =>
  symbolAt("src/routes.ts", name, 6, { kind: "call", routes })

const byId = httpRoute("DELETE", "*/users/{id}")
const byUserId = httpRoute("DELETE", "*/users/{userId}")
const before = registration("router__delete__$users$Zid__d0", byId)
const after = registration("router__delete__$users$ZuserId__d0", byUserId)
const renamed = {
  ...movedChanged(before, after, { apiChanged: true }, "name-signature"),
  throughRoutes: 1,
}
const unread: SymbolUnknown = {
  status: "unknown",
  symbol: before,
  absentFrom: "head",
  reason: "over-size",
}

describe("the route an entry's Symbol serves, in diff.md", () => {
  it.each([
    ["an added", added(after), "**Route**: HTTP `DELETE */users/{userId}`"],
    ["a removed", removed(before), "**Route**: HTTP `DELETE */users/{id}`"],
    [
      "a changed",
      changed(after, { logicChanged: true }),
      "**Route**: HTTP `DELETE */users/{userId}`",
    ],
    ["an unknown", unread, "**Route**: HTTP `DELETE */users/{id}`"],
  ])("is named under %s entry's heading", (_, change, line) => {
    expect(projectChanges([change])).toContain(`\n${line}\n`)
  })

  it.each<[string, readonly Route[], string]>([
    [
      "each of three",
      [httpRoute("GET", "/a"), httpRoute("GET", "/b"), httpRoute("PUT", "/a")],
      "**Routes**: HTTP `GET /a`, HTTP `GET /b`, HTTP `PUT /a`",
    ],
    [
      "the first three of five, and counts the rest",
      ["/a", "/b", "/c", "/d", "/e"].map((path) => httpRoute("GET", path)),
      "**Routes**: HTTP `GET /a`, HTTP `GET /b`, HTTP `GET /c` and 2 more",
    ],
  ])("names %s", (_, routes, line) => {
    expect(projectChanges([added(registration("chain", ...routes))])).toContain(`\n${line}\n`)
  })

  it("is on no line of a Symbol that serves none", () => {
    expect(projectChanges([added(symbolAt("src/a.ts", "helper", 1))])).not.toContain("**Route")
  })
})

describe("a pair whose routes changed", () => {
  const linesOf = (was: IRSymbol, now: IRSymbol) =>
    projectSymbolChanges([movedChanged(was, now, { apiChanged: true })])[0]?.lines.filter((line) =>
      line.includes("route  "),
    )

  it("gets a line for the route each side alone serves", () => {
    expect(
      linesOf(
        registration("chain", httpRoute("GET", "/users"), byId),
        registration("chain", httpRoute("GET", "/users"), byUserId),
      ),
    ).toEqual([
      "- route      HTTP DELETE */users/{id}",
      "+ route      HTTP DELETE */users/{userId}",
    ])
  })

  it("gets one for each route the head no longer serves, when it serves none", () => {
    expect(linesOf(before, symbolAt("src/routes.ts", "handler", 6))).toEqual([
      "- route      HTTP DELETE */users/{id}",
    ])
  })

  it.each<[string, Partial<IRSymbol>, Partial<IRSymbol>, string[]]>([
    ["head", {}, { unplacedRoutes: true }, ["+ route      HTTP GET /b"]],
    ["base", { unplacedRoutes: true }, {}, ["- route      HTTP GET /a"]],
  ])(
    "gets none for a route missing where the %s's scan placed one nowhere",
    (_, base, head, lines) => {
      const [was, now] = [httpRoute("GET", "/a"), httpRoute("GET", "/b")]
      expect(
        linesOf({ ...registration("app", was), ...base }, { ...registration("app", now), ...head }),
      ).toEqual(lines)
    },
  )

  it("gets none where the base serves none, as an IR older than routes does", () => {
    expect(linesOf(symbolAt("src/routes.ts", "handler", 6), after)).toEqual([])
  })

  it("is an API change of a Symbol that moved and serves another route for it, exported or not", () => {
    const was = symbolAt("app/orders/route.ts", "DELETE", 3, {
      routes: [httpRoute("DELETE", "/orders")],
    })
    const now = symbolAt("app/admin/orders/route.ts", "DELETE", 3, {
      visibility: "internal",
      routes: [httpRoute("DELETE", "/admin/orders")],
    })
    const report = projectDiff(
      makeDiff({ symbols: [movedChanged(was, now, { routesChanged: true })] }),
      { head: { symbols: [now], dependencies: [] } },
    )
    expect(headings(report).filter((heading) => heading.includes("API"))).toEqual([
      "## ⚠ API changes",
    ])
    const entry = sectionOf(report, "## ⚠ API changes")
    expect(entry).toContain("**Route**: HTTP `DELETE /admin/orders`")
    expect(entry.filter((line) => /^[-+] /.test(line))).toEqual([
      "- route      HTTP DELETE /orders",
      "+ route      HTTP DELETE /admin/orders",
    ])
    expect(sectionOf(report, "## 🔀 Moved + Changed").join("\n")).toContain("⚠ API changes")
  })

  it("is named in the words a callee's change is summed up in", () => {
    const [summed] = projectSymbolChanges([movedChanged(before, after, { routesChanged: true })])
    expect(summed?.summary).toContain("route changed")
  })

  it.each([
    ["an entry", renamed, "(`name-signature` through 1 route)"],
    [
      "a folded row",
      { ...moved(before, after, "name-signature"), throughRoutes: 2 },
      "(`name-signature` through 2 routes)",
    ],
  ])("counts the routes the pair was made on, in %s", (_, change, rationale) => {
    expect(projectChanges([change])).toContain(rationale)
  })

  it("names the route first in an annotation's details, in plain text", () => {
    const [annotation] = projectDiffAnnotations(makeDiff({ symbols: [renamed] })).annotations
    expect(annotation?.details).toEqual([{ label: "Route", text: "HTTP DELETE */users/{userId}" }])
  })
})
