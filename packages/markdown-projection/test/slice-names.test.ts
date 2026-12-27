import {
  callDependency,
  decorator,
  logicChange,
  makeDiff,
  sectionOf,
  sliceOf,
  symbolAt,
  withCallsTo,
} from "@aburi/test-support"
import type { Dependency, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type CallGraph, projectDiff, projectSliceTitles } from "../src"

const helper = symbolAt("src/money.ts", "roundCents", 1)
const repo = symbolAt("src/repo.ts", "Repo.save", 1)

/** A diff of Slices whose members are each list of `slices`, every member changed. */
function diffOf(slices: readonly (readonly IRSymbol[])[]) {
  const members = slices.flat()
  return makeDiff({
    symbols: [...new Map(members.map((member) => [member.id, logicChange(member)])).values()],
    slices: slices.map((slice) => sliceOf(...slice)),
  })
}

/** The headings of the Slices whose members are each list of `slices`, every member changed. */
function headings(slices: readonly (readonly IRSymbol[])[], head?: CallGraph): string[] {
  return sectionOf(
    projectDiff(diffOf(slices), head === undefined ? {} : { head }),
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

function expressRoute(
  file: string,
  name: string,
  routes: readonly string[],
  path?: string,
  chained = false,
) {
  return symbolAt(file, name, 3, {
    kind: "call",
    extKind: "framework:express:route",
    derivedBy: [
      `call-statement:${routes[0]}`,
      ...(chained ? ["chained-call"] : []),
      ...(path === undefined ? [] : [`path-literal:${path}`]),
      ...routes.map((route) => `framework:express:route:${route}`),
    ],
  })
}

function honoRoute(
  name: string,
  methods: readonly string[],
  path?: string,
  served: readonly [string, string][] = [],
) {
  return symbolAt("src/app.ts", name, 3, {
    kind: "call",
    extKind: "framework:hono:route",
    derivedBy: [
      ...methods.map((method) => `framework:hono:method:${method}`),
      ...(path === undefined ? [] : [`framework:hono:path:${path}`]),
    ],
    ...(served.length === 0
      ? {}
      : {
          routes: served.map(([method, at]) => ({ protocol: "http" as const, method, path: at })),
        }),
  })
}

function honoApp(
  methods: readonly string[],
  path?: string,
  served: readonly [string, string][] = [],
): IRSymbol {
  return {
    ...honoRoute("app", methods, path, served),
    kind: "const",
    extKind: "framework:hono:app",
  }
}

function servedAt(name: string, extKind: string | null, served: readonly [string, string][]) {
  return symbolAt("api/orders.py", name, 3, {
    extKind,
    routes: served.map(([method, path]) => ({ protocol: "http" as const, method, path })),
  })
}

function nextFile(file: string, name: string, role: string, verbs: readonly string[] = []) {
  return symbolAt(file, name, 1, {
    extKind: `framework:next:${role}`,
    derivedBy: [
      role === "page" ? "export-default" : "export-keyword",
      ...(verbs.length === 0
        ? [`framework:next:${role}`]
        : verbs.map((verb) => `framework:next:route:${verb}`)),
    ],
  })
}

function pagesFile(file: string, name: string, role: string, derivedBy: readonly string[] = []) {
  return symbolAt(file, name, 1, {
    extKind: `framework:next:${role}`,
    derivedBy: [
      "export-default",
      ...(derivedBy.length === 0 ? [`framework:next:${role}`] : derivedBy),
      "framework:next:pages-router",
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
      "a NestJS route whose path is a template",
      nestMethod("src/refund.controller.ts", "Ctl.refund", "route", [
        { name: "Post", arguments: ["`:id/refund`"] },
      ]),
      "`POST /invoices/:id/refund`",
      graph([refundCtl]),
    ],
    [
      "a NestJS event stream",
      nestMethod("src/refund.controller.ts", "Ctl.events", "route", [
        { name: "Sse", arguments: ['"events"'] },
      ]),
      "`GET /invoices/events`",
      graph([refundCtl]),
    ],
    [
      "a NestJS event handler naming no event",
      nestMethod("src/billing.ts", "Billing.onAny", "trigger", [
        { name: "OnEvent", arguments: [] },
      ]),
      "`@OnEvent Billing.onAny`",
    ],
    [
      "a NestJS schedule",
      nestMethod("src/jobs.ts", "Jobs.sendReminders", "trigger", [
        { name: "Cron", arguments: ['"0 9 * * *"'] },
      ]),
      "`@Cron Jobs.sendReminders`",
    ],
    [
      "a Hono route, under its app's base path",
      honoRoute("app__post__$invoices$Zid$refund__d0", ["POST"], "/api/invoices/:id/refund"),
      "`POST /api/invoices/:id/refund`",
    ],
    [
      "a Hono route `on` several methods",
      honoRoute("app__on__$invoices$Zid__d0", ["PUT", "DELETE"], "/invoices/:id"),
      "`DELETE, PUT /invoices/:id`",
    ],
    [
      "a Hono route `on` several methods, at the one path the scan served it",
      honoRoute("app__on__$invoices$Zid__d0", ["PUT", "DELETE"], "/invoices/:id", [
        ["PUT", "/invoices/{id}"],
        ["DELETE", "/invoices/{id}"],
      ]),
      "`DELETE, PUT /invoices/{id}`",
    ],
    [
      "a Hono app whose own chain registers one route",
      honoApp(["GET"], "/health", [["GET", "/health"]]),
      "`GET /health`",
    ],
    [
      "a Hono route of a sub-app, at the one path the scan served it",
      honoRoute("orders__delete__$Zid__d0", ["DELETE"], "/:id", [["DELETE", "/api/orders/{id}"]]),
      "`DELETE /api/orders/{id}`",
    ],
    [
      "a Hono route served for every method",
      honoRoute("app__all__$health__d0", ["ALL"], "/health", [["*", "/health"]]),
      "`ALL /health`",
    ],
    [
      "a Hono route of a sub-app mounted twice, at the path its registration writes",
      honoRoute("orders__get__$Zid__d0", ["GET"], "/:id", [
        ["GET", "/v1/orders/{id}"],
        ["GET", "/v2/orders/{id}"],
      ]),
      "`GET /:id`",
    ],
    [
      "a Hono route of an app no mount reaches, at the path its registration writes",
      honoRoute("orders__get__$Zid__d0", ["GET"], "/:id", [["GET", "*/{id}"]]),
      "`GET /:id`",
    ],
    [
      "a function registered in another file, at the one path the scan served it",
      servedAt("show", null, [["GET", "/orders/{id}"]]),
      "`GET /orders/{id}`",
    ],
    [
      "a view of a framework whose plugin writes no path of its own",
      servedAt("OrderList", "framework:django:view", [
        ["GET", "/orders"],
        ["POST", "/orders"],
      ]),
      "`GET, POST /orders`",
    ],
    [
      "a Next.js route handler",
      nextFile("app/api/invoices/[id]/route.ts", "POST", "route", ["POST"]),
      "`POST /api/invoices/[id]`",
    ],
    [
      "a Next.js route handler exported under several verbs",
      nextFile("app/api/invoices/[id]/route.ts", "handler", "route", ["GET", "POST"]),
      "`GET, POST /api/invoices/[id]`",
    ],
    [
      "a Next.js page under a route group and a slot",
      nextFile("src/app/(shop)/@modal/invoices/[id]/page.tsx", "Page", "page"),
      "`page /invoices/[id]`",
    ],
    [
      "a Next.js server action",
      nextFile("src/actions.ts", "createInvoice", "server-action"),
      "`server action createInvoice`",
    ],
    [
      "a Pages Router page",
      pagesFile("apps/web/src/pages/invoices/[id].tsx", "Invoice", "page"),
      "`page /invoices/[id]`",
    ],
    [
      "a Pages Router index page",
      pagesFile("pages/blog/index.tsx", "Blog", "page"),
      "`page /blog`",
    ],
    [
      "a Pages Router 404 page",
      pagesFile("pages/404.tsx", "Missing", "not-found"),
      "`not-found /404`",
    ],
    [
      "a Pages Router page whose name opens with `_`",
      pagesFile("pages/_offline.tsx", "Offline", "page"),
      "`page /_offline`",
    ],
    [
      "a Pages Router API route",
      pagesFile("pages/api/invoices/[id].ts", "handler", "api-route"),
      "`ALL /api/invoices/[id]`",
    ],
    [
      "a Pages Router data function",
      pagesFile("pages/invoices/[id].tsx", "getServerSideProps", "data", [
        "framework:next:data:getServerSideProps",
      ]),
      "`getServerSideProps /invoices/[id]`",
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
      expressRoute("src/server.ts", "app__post__$a__d0", ["app.post", "app.get"], "/a", true),
    ],
    [
      "an Express chain registering one method, as under two paths",
      expressRoute("src/server.ts", "app__get__$a__d0", ["app.get"], "/a", true),
    ],
    [
      "an Express route whose path is no literal",
      expressRoute("src/server.ts", "app__get__ROUTES_x__d0", ["app.get"]),
    ],
    [
      "a Hono chain registering routes at two paths",
      honoRoute("app__post__$b__d0", ["GET", "POST"]),
    ],
    ["a Hono app registering no route", honoApp([])],
    [
      "a function served at two paths",
      servedAt("health", "framework:fastapi:route", [
        ["GET", "/health"],
        ["GET", "/healthz"],
      ]),
    ],
    [
      "one served under a prefix no file says",
      servedAt("show", "framework:fastapi:route", [["GET", "*/{id}"]]),
    ],
    [
      "a NestJS method guarded but not routed",
      nestMethod("src/ctl.ts", "Ctl.guarded", "handler", [
        { name: "UseGuards", arguments: ["AuthGuard"] },
      ]),
    ],
    ["a Next.js page under two app directories", nextFile("app/app/page.tsx", "Page", "page")],
    [
      "a Next.js page intercepting a route a level up",
      nextFile("app/feed/(..)photo/[id]/page.tsx", "Page", "page"),
    ],
    [
      "a Next.js page intercepting a route from the root",
      nextFile("app/feed/@modal/(...)photo/[id]/page.tsx", "Page", "page"),
    ],
    [
      "a Pages Router custom App, which wraps every page",
      pagesFile("pages/_app.tsx", "App", "app"),
    ],
    [
      "a Pages Router error page no request reaches by its path",
      pagesFile("src/pages/_error.tsx", "Oops", "error"),
    ],
    [
      "a custom Document's getInitialProps",
      pagesFile("pages/_document.tsx", "Doc::getInitialProps", "data", [
        "framework:next:data:getInitialProps",
      ]),
    ],
    [
      "a Pages Router page under two pages directories",
      pagesFile("pages/pages/a.tsx", "A", "page"),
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
      "whose path is two templates joined",
      nestMethod("src/refund.controller.ts", "Ctl.refund", "route", [
        { name: "Post", arguments: ["`:id/` + SEG + `/refund`"] },
      ]),
      graph([refundCtl]),
    ],
    [
      "whose template substitutes a value",
      nestMethod("src/refund.controller.ts", "Ctl.refund", "route", [
        { name: "Post", arguments: [`\`\${ID}/refund\``] },
      ]),
      graph([refundCtl]),
    ],
    [
      "whose template holds an escape",
      nestMethod("src/refund.controller.ts", "Ctl.refund", "route", [
        { name: "Post", arguments: ["`:id\\/refund`"] },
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

  it("tells apart Slices that hold one label by where their trees open", () => {
    const health = (file: string) =>
      withCallsTo(expressRoute(file, "app__get__$health__d0", ["app.get"], "/health"), [helper, 2])
    const other = symbolAt("src/clock.ts", "now", 1)
    const orders = health("src/orders.ts")
    const users = withCallsTo(
      expressRoute("src/users.ts", "app__get__$health__d0", ["app.get"], "/health"),
      [other, 2],
    )
    expect(
      headings([
        [orders, helper],
        [users, other],
      ]),
    ).toEqual([
      "### `GET /health` via `orders.ts app__get__$health__d0` (2 symbols)",
      "### `GET /health` via `users.ts app__get__$health__d0` (2 symbols)",
    ])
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
        callDependency(outer, inner),
        callDependency(inner, svc),
        callDependency(other, svcB),
        callDependency(svc, repo),
        callDependency(svcB, repo),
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

    it("keeps the members' names when nothing above them in the graph has a label", () => {
      const caller = symbolAt("src/cli.ts", "main", 1)
      const plain = graph(
        [caller, svc, repo],
        [callDependency(caller, svc), callDependency(svc, repo)],
      )
      expect(headings([flow], plain)).toEqual(["### From `Svc.refund` (2 symbols)"])
    })

    it("keeps the members' names when the walk above them stops at its limit", () => {
      const chain = Array.from({ length: 10_005 }, (_, n) =>
        symbolAt(`src/chain/${n}.ts`, `link${n}`, 1, { visibility: "internal" }),
      )
      const long = graph(
        [svc, repo, inner, ...chain],
        [
          callDependency(inner, svc),
          callDependency(svc, repo),
          ...chain.map((link, n) =>
            callDependency(link, n === 0 ? svc : (chain[n - 1] as IRSymbol)),
          ),
        ],
      )
      expect(headings([flow], long)).toEqual(["### From `Svc.refund` (2 symbols)"])
    })

    it("tells apart Slices reached from one entry point by where their trees open", () => {
      const a = symbolAt("src/a.ts", "a", 1)
      const b = symbolAt("src/b.ts", "b", 1)
      const both = graph(
        [inner, a, b, helper, repo],
        [callDependency(inner, a), callDependency(inner, b)],
      )
      expect(
        headings(
          [
            [withCallsTo(a, [helper, 2]), helper],
            [withCallsTo(b, [repo, 2]), repo],
          ],
          both,
        ),
      ).toEqual([
        "### Reached from `POST /invoices/:id/refund` via `a` (2 symbols)",
        "### Reached from `POST /invoices/:id/refund` via `b` (2 symbols)",
      ])
    })
  })
})

describe("projectSliceTitles — what the report heads each Slice with", () => {
  const health = (file: string, callee: IRSymbol) =>
    withCallsTo(expressRoute(file, "app__get__$health__d0", ["app.get"], "/health"), [callee, 2])
  const clock = symbolAt("src/clock.ts", "now", 1)
  const svc = symbolAt("src/svc.ts", "Svc.refund", 1)
  const route = expressRoute("src/server.ts", "route", ["app.post"], "/invoices/:id/refund")
  const above = graph([route, svc, repo], [callDependency(route, svc), callDependency(svc, repo)])

  it.each<[string, readonly (readonly IRSymbol[])[], CallGraph?]>([
    [
      "a Slice holding a route",
      [[withCallsTo(refundRoute, [helper, 2]), helper]],
      graph([refundCtl]),
    ],
    ["a Slice reached from a route", [[withCallsTo(svc, [repo, 2]), repo]], above],
    ["a Slice named by its members", [[withCallsTo(svc, [repo, 2]), repo]]],
    [
      "two Slices that hold one label",
      [
        [health("src/orders.ts", helper), helper],
        [health("src/users.ts", clock), clock],
      ],
    ],
  ])("reads as the heading of %s, without its count", (_, slices, head) => {
    const options = head === undefined ? {} : { head }
    const titles = [...projectSliceTitles(diffOf(slices), options).values()]
    expect(titles.map((title) => `### ${title}`)).toEqual(
      headings(slices, head).map((heading) => heading.replace(/ \(\d+ symbols\)$/, "")),
    )
  })

  it("heads no Slice of one member, which the report lists among standalone changes", () => {
    expect(projectSliceTitles(diffOf([[helper], [withCallsTo(svc, [repo, 2]), repo]])).size).toBe(1)
  })
})
