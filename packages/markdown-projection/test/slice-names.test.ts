import {
  changed,
  decorator,
  dependency,
  makeDiff,
  sectionOf,
  sliceOf,
  symbolAt,
  withCallsTo,
} from "@aburi/test-support"
import type { Dependency, Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type CallGraph, projectDiff } from "../src"

const helper = symbolAt("src/money.ts", "roundCents", 1)
const repo = symbolAt("src/repo.ts", "Repo.save", 1)

const logicChange = (symbol: IRSymbol): SymbolChange => changed(symbol, { logicChanged: true })

function calls(from: IRSymbol, to: IRSymbol): Dependency {
  return dependency({ from: from.id, to: to.id, via: "call" })
}

/** The headings of the Slices whose members are each list of `slices`, every member changed. */
function headings(slices: readonly (readonly IRSymbol[])[], head?: CallGraph): string[] {
  const members = slices.flat()
  const diff = makeDiff({
    symbols: [...new Map(members.map((member) => [member.id, logicChange(member)])).values()],
    slices: slices.map((slice) => sliceOf(...slice)),
  })
  return sectionOf(
    projectDiff(diff, head === undefined ? {} : { head }),
    "## 🧵 Slice View",
  ).filter((line) => line.startsWith("### "))
}

/** The heading of a Slice of `entry` calling a helper. */
function headingOf(entry: IRSymbol, head?: CallGraph): string | undefined {
  return headings([[withCallsTo(entry, [helper, 2]), helper]], head)[0]
}

function graph(symbols: readonly IRSymbol[], dependencies: readonly Dependency[] = []): CallGraph {
  return { symbols, dependencies }
}

function controller(file: string, prefix: readonly string[]): IRSymbol {
  return symbolAt(file, "Ctl", 1, {
    kind: "class",
    extKind: "framework:nestjs:controller",
    derivedBy: ["framework:nestjs:controller"],
    decorators: [decorator({ name: "Controller", arguments: [...prefix], boundary: true })],
  })
}

function nestMethod(
  file: string,
  name: string,
  role: "route" | "trigger" | "handler",
  decorators: readonly { name: string; arguments: readonly string[] }[],
  exported: string = decorators[0]?.name ?? "",
): IRSymbol {
  return symbolAt(file, name, 5, {
    kind: "method",
    extKind: role === "route" ? "framework:nestjs:route" : null,
    derivedBy: ["class-method", `framework:nestjs:${role}:${exported}`],
    decorators: decorators.map((each) =>
      decorator({ name: each.name, arguments: [...each.arguments], boundary: true }),
    ),
  })
}

function expressRoute(file: string, name: string, routes: readonly string[], path?: string) {
  return symbolAt(file, name, 3, {
    kind: "call",
    extKind: "framework:express:route",
    derivedBy: [
      `call-statement:${routes[0]}`,
      ...(path === undefined ? [] : [`path-literal:${path}`]),
      ...routes.map((route) => `framework:express:route:${route}`),
    ],
  })
}

const refundCtl = controller("src/refund.controller.ts", ['"invoices"'])
const refundRoute = nestMethod(
  "src/refund.controller.ts",
  "Ctl.refund",
  "route",
  [
    { name: "UseGuards", arguments: ["AuthGuard"] },
    { name: "Post", arguments: ['":id/refund"'] },
  ],
  "Post",
)

describe("projectDiff — a Slice named after its entry points", () => {
  it.each<[string, IRSymbol, string, CallGraph?]>([
    [
      "an Express route",
      expressRoute(
        "src/server.ts",
        "app__post__$invoices$Zid$refund__d0",
        ["app.post"],
        "/invoices/:id/refund",
      ),
      "`POST /invoices/:id/refund`",
    ],
    [
      "a NestJS route under a controller only the head holds",
      refundRoute,
      "`POST /invoices/:id/refund`",
      graph([refundCtl]),
    ],
    [
      "a NestJS event handler",
      nestMethod("src/billing.ts", "Billing.onPaid", "trigger", [
        { name: "OnEvent", arguments: ['"invoice.paid"'] },
      ]),
      "`@OnEvent invoice.paid`",
    ],
    [
      "a NestJS schedule",
      nestMethod("src/jobs.ts", "Jobs.sendReminders", "trigger", [
        { name: "Cron", arguments: ['"0 9 * * *"'] },
      ]),
      "`@Cron Jobs.sendReminders`",
    ],
    [
      "a Next.js route handler",
      symbolAt("app/api/invoices/[id]/route.ts", "POST", 1, {
        extKind: "framework:next:route",
        derivedBy: ["export-keyword", "framework:next:route:POST"],
      }),
      "`POST /api/invoices/[id]`",
    ],
    [
      "a Next.js page under a route group and a slot",
      symbolAt("src/app/(shop)/@modal/invoices/[id]/page.tsx", "Page", 1, {
        extKind: "framework:next:page",
        derivedBy: ["export-default", "framework:next:page"],
      }),
      "`page /invoices/[id]`",
    ],
    [
      "a Next.js server action",
      symbolAt("src/actions.ts", "createInvoice", 1, {
        extKind: "framework:next:server-action",
        derivedBy: ["export-keyword", "framework:next:server-action"],
      }),
      "`server action createInvoice`",
    ],
    [
      "a tRPC procedure",
      symbolAt("src/trpc.ts", "refund", 1, {
        kind: "const",
        extKind: "framework:trpc:procedure",
        derivedBy: ["framework:trpc:procedure:publicProcedure.mutation"],
      }),
      "`mutation refund`",
    ],
    [
      "another plugin's boundary decorator",
      symbolAt("src/jobs.ts", "Jobs.run", 1, {
        kind: "method",
        decorators: [decorator({ name: "Process", arguments: ['"email"'], boundary: true })],
      }),
      "`@Process Jobs.run`",
    ],
  ])("names a Slice holding %s by its label", (_, entry, name, head) => {
    expect(headingOf(entry, head)).toBe(`### ${name} (2 symbols)`)
  })

  it("reads a controller the Diff changed, and an empty path on both", () => {
    const ctl = controller("src/root.controller.ts", [])
    const list = nestMethod("src/root.controller.ts", "Ctl.list", "route", [
      { name: "Get", arguments: [] },
    ])
    const diff = makeDiff({
      symbols: [logicChange(ctl), logicChange(withCallsTo(list, [helper, 2])), logicChange(helper)],
      slices: [sliceOf(list, helper)],
    })
    expect(sectionOf(projectDiff(diff), "## 🧵 Slice View")).toContain("### `GET /` (2 symbols)")
  })

  it.each<[string, IRSymbol]>([
    [
      "Express middleware",
      symbolAt("src/server.ts", "app__use__auth__d0", 2, {
        kind: "call",
        extKind: "framework:express:middleware",
        derivedBy: ["call-statement:app.use", "framework:express:middleware:app.use", "arity-3"],
      }),
    ],
    [
      "an Express chain registering two methods",
      expressRoute("src/server.ts", "app__post__$a__d0", ["app.post", "app.get"], "/a"),
    ],
    [
      "a NestJS method guarded but not routed",
      nestMethod("src/ctl.ts", "Ctl.guarded", "handler", [
        { name: "UseGuards", arguments: ["AuthGuard"] },
      ]),
    ],
    [
      "a Next.js page under two app directories",
      symbolAt("app/app/page.tsx", "Page", 1, {
        extKind: "framework:next:page",
        derivedBy: ["export-default", "framework:next:page"],
      }),
    ],
  ])("leaves %s unnamed", (_, entry) => {
    expect(headingOf(entry)).toBe(`### From \`${entry.name}\` (2 symbols)`)
  })

  it.each<[string, IRSymbol, CallGraph?]>([
    ["whose class nothing holds", refundRoute],
    [
      "whose path is not a literal",
      nestMethod("src/refund.controller.ts", "Ctl.refund", "route", [
        { name: "Post", arguments: ["ROUTES.refund"] },
      ]),
      graph([refundCtl]),
    ],
    [
      "whose controller takes options",
      refundRoute,
      graph([controller("src/refund.controller.ts", ['{ path: "invoices" }'])]),
    ],
    [
      "whose decorator was imported under another name",
      nestMethod(
        "src/refund.controller.ts",
        "Ctl.refund",
        "route",
        [{ name: "P", arguments: ['":id/refund"'] }],
        "Post",
      ),
      graph([refundCtl]),
    ],
  ])("writes a NestJS route %s as its decorator and name", (_, entry, head) => {
    expect(headingOf(entry, head)).toBe("### `@Post Ctl.refund` (2 symbols)")
  })

  it.each<[string, string[], string]>([
    [
      "sharing a path",
      ["/invoices/:id", "/invoices/:id/refund"],
      "2 entry points under `/invoices/:id`",
    ],
    ["sharing no segment", ["/invoices", "/payments"], "`GET /invoices` and 1 more"],
    ["alike", ["/invoices", "/invoices"], "`GET /invoices`"],
  ])("names a Slice holding several routes %s", (_, paths, name) => {
    const routes = paths.map((path, i) =>
      withCallsTo(expressRoute(`src/r${i}.ts`, `app__get__d${i}`, ["app.get"], path), [helper, 2]),
    )
    expect(headings([[...routes, helper]])).toEqual([`### ${name} (${routes.length + 1} symbols)`])
  })

  it("names a Slice holding a route and a schedule by the first and a count", () => {
    const cron = withCallsTo(
      nestMethod("src/a.ts", "Jobs.sweep", "trigger", [
        { name: "Cron", arguments: ['"* * * * *"'] },
      ]),
      [helper, 2],
    )
    const route = withCallsTo(expressRoute("src/b.ts", "app__get__d0", ["app.get"], "/invoices"), [
      helper,
      2,
    ])
    expect(headings([[cron, route, helper]])).toEqual([
      "### `@Cron Jobs.sweep` and 1 more (3 symbols)",
    ])
  })

  describe("from the head's call graph", () => {
    const svc = symbolAt("src/svc.ts", "Svc.refund", 1)
    const svcB = symbolAt("src/svc.ts", "Svc.void", 9)
    const inner = expressRoute("src/server.ts", "inner", ["app.post"], "/invoices/:id/refund")
    const outer = expressRoute("src/server.ts", "outer", ["app.post"], "/bulk")
    const other = expressRoute("src/server.ts", "other", ["app.post"], "/invoices/:id/void")
    const head = graph(
      [svc, svcB, repo, inner, outer, other],
      [
        calls(outer, inner),
        calls(inner, svc),
        calls(other, svcB),
        calls(svc, repo),
        calls(svcB, repo),
      ],
    )
    const flow = [withCallsTo(svc, [repo, 2]), repo]

    it("names a Slice by the first entry point above its start", () => {
      expect(headings([flow], head)).toEqual([
        "### Reached from `POST /invoices/:id/refund` (2 symbols)",
      ])
    })

    it("names a Slice with two starts by the paths the entry points above them share", () => {
      expect(
        headings([[withCallsTo(svc, [repo, 2]), withCallsTo(svcB, [repo, 3]), repo]], head),
      ).toEqual(["### Reached from 2 entry points under `/invoices/:id` (3 symbols)"])
    })

    it("names a Slice by an entry point it holds before one above it", () => {
      expect(headings([[withCallsTo(inner, [svc, 2]), svc]], head)).toEqual([
        "### `POST /invoices/:id/refund` (2 symbols)",
      ])
    })

    it("keeps the members' names without the graph", () => {
      expect(headings([flow])).toEqual(["### From `Svc.refund` (2 symbols)"])
    })
  })
})
