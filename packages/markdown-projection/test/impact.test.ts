import {
  callDependency,
  changed,
  decorator,
  dependency,
  makeDiff,
  movedChanged,
  sectionOf,
  symbolAt,
} from "@aburi/test-support"
import type { Dependency, Symbol as IRSymbol, SymbolChange } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { type CallGraph, projectDiff } from "../src"

const handler = symbolAt("src/invoice.controller.ts", "InvoiceController.create", 10, {
  decorators: [decorator({ name: "Post", raw: 'Post("/invoices")', boundary: true })],
})
const service = symbolAt("src/invoice.service.ts", "InvoiceService.create", 5)
const helper = symbolAt("src/money.ts", "roundCents", 1)
const formatter = symbolAt("src/format.ts", "formatTotal", 3, { visibility: "internal" })
const exported = symbolAt("src/index.ts", "printInvoice", 1)
const spec = symbolAt("test/money.test.ts", "<module>", 1, { inTestFile: true })

const HEAD: CallGraph = {
  symbols: [handler, service, helper, formatter, exported, spec],
  dependencies: [
    callDependency(handler, service),
    callDependency(service, helper),
    callDependency(formatter, helper),
    callDependency(exported, formatter),
    callDependency(spec, helper),
  ],
}

function project(changes: SymbolChange[], head: CallGraph | null = HEAD): string {
  return projectDiff(makeDiff({ symbols: changes }), head === null ? {} : { head })
}

/** The Callers and Entry points lines of the entry headed by `symbol`'s name, wherever it is. */
function impactOf(md: string, symbol: IRSymbol): string[] {
  const lines = md.split("\n")
  const start = lines.findIndex((line) => line.startsWith(`### \`${symbol.name}\``))
  if (start === -1) throw new Error(`no entry for ${symbol.name} in:\n${md}`)
  const end = lines.indexOf("", start)
  return lines
    .slice(start + 1, end)
    .filter((line) => line.startsWith("**Callers**") || line.startsWith("**Entry points**"))
}

function overviewRowOf(md: string, symbol: IRSymbol): string {
  const row = sectionOf(md, "## 📋 Overview").find((line) =>
    line.includes(`| \`${symbol.name}\` |`),
  )
  if (row === undefined) throw new Error(`no overview row for ${symbol.name} in:\n${md}`)
  return row
}

/** A logic change to `target`, projected over a head of `symbols` and the calls between them. */
function walked(target: IRSymbol, symbols: IRSymbol[], edges: Dependency[]): string[] {
  const md = project([changed(target, { logicChanged: true })], {
    symbols: [target, ...symbols],
    dependencies: edges,
  })
  return impactOf(md, target)
}

describe("an entry's callers and entry points", () => {
  it("counts the resolved callers by file, the test callers apart, and walks up to each entry point", () => {
    const md = project([changed(helper, { logicChanged: true })])
    expect(sectionOf(md, "## 🔧 Logic changes").slice(2, 7)).toEqual([
      "### `roundCents` *(function)*",
      "**File**: `src/money.ts:1`",
      "**Callers**: 2 in 2 files · 1 in tests",
      "**Entry points**: `@Post InvoiceController.create`, `printInvoice`",
      "",
    ])
  })

  it("says how many of the callers this diff changed too", () => {
    const md = project([
      changed(helper, { logicChanged: true }),
      changed(service, { logicChanged: true }),
    ])
    expect(impactOf(md, helper)).toContain(
      "**Callers**: 2 in 2 files · 1 changed here · 1 in tests",
    )
  })

  it("says none were resolved rather than that nothing calls it, and calls a boundary its own entry point", () => {
    const md = project([changed(handler, { logicChanged: true })])
    expect(impactOf(md, handler)).toEqual([
      "**Callers**: none resolved",
      "**Entry points**: itself",
    ])
  })

  it("names no entry point for a public Symbol no resolved call reaches, whose callers may be unresolved", () => {
    const md = project([changed(exported, { logicChanged: true })])
    expect(impactOf(md, exported)).toEqual(["**Callers**: none resolved"])
  })

  it("names three entry points and counts the rest", () => {
    const roots = [1, 2, 3, 4, 5].map((n) => symbolAt(`src/r${n}.ts`, `root${n}`, 1))
    expect(
      walked(
        helper,
        roots,
        roots.map((root) => callDependency(root, helper)),
      ),
    ).toContain("**Entry points**: `root1`, `root2`, `root3` and 2 more")
  })

  it("writes neither line without the head's call graph", () => {
    const md = project([changed(helper, { logicChanged: true })], null)
    expect(md).not.toContain("**Callers**")
    expect(md).not.toContain("**Entry points**")
  })

  it("writes neither line, on any entry, for a head that resolved no call", () => {
    const md = project([changed(helper, { logicChanged: true })], {
      symbols: HEAD.symbols,
      dependencies: [dependency({ from: service.id, to: helper.id, via: "import" })],
    })
    expect(md).not.toContain("**Callers**")
    expect(md).not.toContain("**Entry points**")
  })

  it.each<[string, SymbolChange, string]>([
    [
      "an added Symbol, whose callers are new too",
      { status: "added", symbol: helper },
      "## ➕ Added",
    ],
    [
      "a removed Symbol, which the head no longer has",
      { status: "removed", symbol: helper },
      "## ➖ Removed",
    ],
  ])("writes neither line for %s", (_, change, heading) => {
    expect(sectionOf(project([change]), heading).join("\n")).not.toContain("**Callers**")
  })

  it("counts a constructor's callers as those that build its class, and walks up from them", () => {
    const built = symbolAt("src/errors.ts", "GitError", 1, { kind: "class" })
    const ctor = symbolAt("src/errors.ts", "GitError.constructor", 2, { kind: "constructor" })
    const subclass = symbolAt("src/errors.ts", "TagError.constructor", 9, { kind: "constructor" })
    expect(
      walked(
        ctor,
        [built, subclass, service, handler],
        [
          callDependency(service, built),
          callDependency(subclass, built),
          callDependency(service, ctor),
          callDependency(ctor, built),
          callDependency(handler, service),
        ],
      ),
    ).toEqual([
      "**Callers**: 2 in 2 files",
      "**Entry points**: `@Post InvoiceController.create`, `TagError.constructor`",
    ])
  })

  it("reads a moved and changed pair's callers off its head side", () => {
    const moved = symbolAt("src/cents.ts", "roundCents", 4)
    const md = project([movedChanged(helper, moved, { logicChanged: true })], {
      symbols: [moved, service, handler],
      dependencies: [callDependency(handler, service), callDependency(service, moved)],
    })
    expect(impactOf(md, moved)).toEqual([
      "**Callers**: 1 in 1 file",
      "**Entry points**: `@Post InvoiceController.create`",
    ])
  })
})

describe("the walk up to the entry points", () => {
  const target = symbolAt("src/target.ts", "target", 1)
  const at = (name: string, overrides: Parameters<typeof symbolAt>[3] = {}) =>
    symbolAt("src/callers.ts", name, 1, overrides)
  const internal = (name: string) => at(name, { visibility: "internal" })
  const route = at("handle", {
    kind: "method",
    decorators: [decorator({ name: "Get", boundary: true })],
  })

  it.each<[string, IRSymbol[], Dependency[], string[]]>(
    (() => {
      const [a, b] = [at("a"), at("b")]
      const [loopA, loopB] = [internal("loopA"), internal("loopB")]
      const outer = at("outer")
      const lonely = internal("lonely")
      const [zRoot, aRoot, middle] = [at("zRoot"), at("aRoot"), internal("middle")]
      return [
        [
          "counts two callers in one file as one file",
          [a, b],
          [callDependency(a, target), callDependency(b, target)],
          ["**Callers**: 2 in 1 file", "**Entry points**: `a`, `b`"],
        ],
        [
          "stops at the boundary above two Symbols that call each other",
          [loopA, loopB, route],
          [
            callDependency(loopA, target),
            callDependency(loopA, loopB),
            callDependency(loopB, loopA),
            callDependency(route, loopB),
          ],
          ["**Callers**: 1 in 1 file", "**Entry points**: `@Get handle`"],
        ],
        [
          "walks no further than a boundary, past its public caller",
          [route, outer],
          [callDependency(route, target), callDependency(outer, route)],
          ["**Callers**: 1 in 1 file", "**Entry points**: `@Get handle`"],
        ],
        [
          "names no internal Symbol nothing calls",
          [lonely],
          [callDependency(lonely, target)],
          ["**Callers**: 1 in 1 file"],
        ],
        [
          "names the handlers first, then the others by id, in whatever order the edges come",
          [zRoot, aRoot, middle, route],
          [
            callDependency(route, middle),
            callDependency(middle, target),
            callDependency(aRoot, target),
            callDependency(zRoot, target),
          ].reverse(),
          ["**Callers**: 3 in 1 file", "**Entry points**: `@Get handle`, `aRoot`, `zRoot`"],
        ],
      ]
    })(),
  )("%s", (_, symbols, edges, expected) => {
    expect(walked(target, symbols, edges)).toEqual(expected)
  })

  it("counts a recursive Symbol's call to itself neither as a caller nor as changed here", () => {
    const caller = at("caller")
    const md = project([changed(target, { logicChanged: true })], {
      symbols: [target, caller],
      dependencies: [callDependency(target, target), callDependency(caller, target)],
    })
    expect(impactOf(md, target)).toEqual(["**Callers**: 1 in 1 file", "**Entry points**: `caller`"])
  })

  it.each<[string, IRSymbol, IRSymbol, string]>([
    [
      "a React hook up to the component that calls it",
      at("usePrice", { extKind: "framework:react:hook" }),
      at("ProductCard", { extKind: "framework:react:component" }),
      "ProductCard",
    ],
    [
      "a tRPC base procedure up to the procedure built on it",
      at("protectedProcedure", { kind: "const", extKind: "framework:trpc:base-procedure" }),
      at("deletePost", {
        kind: "const",
        extKind: "framework:trpc:procedure",
        derivedBy: ["framework:trpc:procedure:protectedProcedure.mutation"],
      }),
      "mutation deletePost",
    ],
    [
      "a NestJS provider's method up to the route calling it",
      at("InvoicesService.void", { kind: "method" }),
      at("InvoicesController.void", {
        kind: "method",
        extKind: "framework:nestjs:route",
        decorators: [decorator({ name: "Post", boundary: true })],
      }),
      "@Post InvoicesController.void",
    ],
  ])("passes %s", (_, through, top, written) => {
    expect(
      walked(
        target,
        [through, top],
        [callDependency(through, target), callDependency(top, through)],
      ),
    ).toEqual(["**Callers**: 1 in 1 file", `**Entry points**: \`${written}\``])
  })

  it.each<[string, IRSymbol, boolean]>([
    ["a Next.js route handler", at("POST", { extKind: "framework:next:route" }), true],
    ["a Next.js page", at("Page", { extKind: "framework:next:page" }), true],
    ["a Next.js server action", at("save", { extKind: "framework:next:server-action" }), true],
    ["a Next.js API route", at("handler", { extKind: "framework:next:api-route" }), true],
    ["a Next.js data function", at("getServerSideProps", { extKind: "framework:next:data" }), true],
    ["a Next.js custom App", at("App", { extKind: "framework:next:app" }), true],
    ["a Next.js custom Document", at("Doc", { extKind: "framework:next:document" }), true],
    ["a Next.js config", at("config", { kind: "const", extKind: "framework:next:config" }), false],
    [
      "an Express route",
      at("router__get__$users__d0", { kind: "call", extKind: "framework:express:route" }),
      true,
    ],
    [
      "an Express middleware registration",
      at("app__use__d0", { kind: "call", extKind: "framework:express:middleware" }),
      true,
    ],
    [
      "a function registering on an Express app, which holds the routes it registers",
      at("registerRoutes", { kind: "function", extKind: "framework:express:registrar" }),
      true,
    ],
    [
      "a Fastify route",
      at("app__get__$users__d0", { kind: "call", extKind: "framework:fastify:route" }),
      true,
    ],
    [
      "a Fastify plugin, which holds the routes it serves",
      at("users", { kind: "function", extKind: "framework:fastify:plugin" }),
      true,
    ],
    [
      "a function making a Fastify instance, which holds the routes it serves",
      at("build", { kind: "function", extKind: "framework:fastify:factory" }),
      true,
    ],
    [
      "a React Router route config, which only names the modules it routes to",
      at("<default>", { kind: "const", extKind: "framework:react-router:routes" }),
      false,
    ],
    [
      "a Fastify hook",
      at("app__addHook__onRequest__d0", { kind: "call", extKind: "framework:fastify:hook" }),
      true,
    ],
    [
      "a Fastify error handler",
      at("app__setErrorHandler__d0", { kind: "call", extKind: "framework:fastify:error-handler" }),
      true,
    ],
    [
      "a Fastify not-found handler",
      at("app__setNotFoundHandler__d0", {
        kind: "call",
        extKind: "framework:fastify:not-found-handler",
      }),
      true,
    ],
    ["a Hono app", at("app", { kind: "const", extKind: "framework:hono:app" }), true],
    ...[
      ["a FastAPI path operation", "framework:fastapi:route", true],
      ["a function registering on a FastAPI router", "framework:fastapi:registrar", true],
      ["a FastAPI router", "framework:fastapi:router", false],
      ["a Flask view function", "framework:flask:route", true],
      ["a Flask hook", "framework:flask:middleware", true],
      ["a Flask blueprint", "framework:flask:blueprint", false],
      ["a Django view", "framework:django:view", true],
      ["a Django URLconf", "framework:django:urlconf", true],
      ["the middleware a Django setting lists", "framework:django:middleware", false],
      ["a gin handler", "framework:gin:handler", true],
      ["a gin route group a package variable holds", "framework:gin:group", false],
      ["an axum handler", "framework:axum:handler", true],
      ["an axum extractor", "framework:axum:extractor", true],
      ["a Koa router whose chain registers its routes", "framework:koa:router", true],
      ["a Koa middleware a module defines", "framework:koa:middleware-definition", false],
      ["an Astro endpoint", "framework:astro:endpoint", true],
      ["an Astro middleware onRequest runs", "framework:astro:middleware-definition", false],
    ].map(([title, extKind, isHandler]): [string, IRSymbol, boolean] => [
      String(title),
      at("handled", { extKind: String(extKind) }),
      isHandler === true,
    ]),
    [
      "a function no plugin classifies, served where another file registers it",
      at("show", { routes: [{ protocol: "http", method: "GET", path: "/orders/{id}" }] }),
      true,
    ],
    [
      "a Hono route",
      at("app__get__$users__d0", { kind: "call", extKind: "framework:hono:route" }),
      true,
    ],
    [
      "a Hono middleware registration",
      at("app__use__logger__d0", { kind: "call", extKind: "framework:hono:middleware" }),
      true,
    ],
    [
      "a Hono error handler",
      at("app__onError__d0", { kind: "call", extKind: "framework:hono:error-handler" }),
      true,
    ],
    [
      "a Hono not-found handler",
      at("app__notFound__d0", { kind: "call", extKind: "framework:hono:not-found-handler" }),
      true,
    ],
    ["a NestJS route", route, true],
    [
      "a tRPC procedure",
      at("listPosts", { kind: "const", extKind: "framework:trpc:procedure" }),
      true,
    ],
    [
      "a Nitro server route",
      at("<default>", { kind: "const", extKind: "framework:nitro:route" }),
      true,
    ],
    [
      "a Nitro server middleware",
      at("<default>", { kind: "const", extKind: "framework:nitro:middleware" }),
      true,
    ],
    [
      "a @Cron job",
      at("Jobs.nightly", {
        kind: "method",
        decorators: [decorator({ name: "Cron", boundary: true })],
      }),
      true,
    ],
    ["a React hook", at("usePrice", { extKind: "framework:react:hook" }), false],
    ["a React component", at("ProductCard", { extKind: "framework:react:component" }), false],
    [
      "a tRPC base procedure",
      at("authed", { kind: "const", extKind: "framework:trpc:base-procedure" }),
      false,
    ],
    [
      "an Express router",
      at("router", { kind: "const", extKind: "framework:express:router" }),
      false,
    ],
    [
      "a Fastify plugin registration",
      at("app__register__users__d0", { kind: "call", extKind: "framework:fastify:register" }),
      false,
    ],
    [
      "a Fastify instance",
      at("app", { kind: "const", extKind: "framework:fastify:instance" }),
      false,
    ],
    [
      "a Hono sub-app mount",
      at("app__route__$users__d0", { kind: "call", extKind: "framework:hono:mount" }),
      false,
    ],
    [
      "a Hono middleware definition",
      at("auth", { kind: "const", extKind: "framework:hono:middleware-definition" }),
      false,
    ],
    [
      "a NestJS provider class",
      at("InvoicesService", {
        kind: "class",
        extKind: "framework:nestjs:provider",
        decorators: [decorator({ name: "Injectable", boundary: true })],
      }),
      false,
    ],
    [
      "a SvelteKit page option",
      at("prerender", { kind: "const", extKind: "framework:sveltekit:page-option" }),
      false,
    ],
    [
      "a Framework hint's extKind",
      at("OrderHandler", { extKind: "framework:hint:acme:handler" }),
      false,
    ],
  ])("says whether %s is its own entry point", (_, symbol, itself) => {
    const md = project([changed(symbol, { logicChanged: true })], {
      symbols: [symbol, target],
      dependencies: [callDependency(symbol, target)],
    })
    expect(impactOf(md, symbol).includes("**Entry points**: itself")).toBe(itself)
  })

  it.each([
    "loader",
    "action",
    "client-loader",
    "client-action",
    "middleware",
    "client-middleware",
    "component",
    "layout",
    "error-boundary",
    "hydrate-fallback",
    "meta",
    "links",
    "headers",
    "should-revalidate",
  ])("takes a React Router route module's %s export as its own entry point", (role) => {
    const symbol = at("routeExport", { extKind: `framework:react-router:${role}` })
    const md = project([changed(symbol, { logicChanged: true })], {
      symbols: [symbol, target],
      dependencies: [callDependency(symbol, target)],
    })
    expect(impactOf(md, symbol)).toContain("**Entry points**: itself")
  })

  it.each([
    "endpoint",
    "page-load",
    "layout-load",
    "page-server-load",
    "layout-server-load",
    "actions",
    "action",
    "entries",
    "handle",
    "handle-fetch",
    "handle-error",
    "init",
    "reroute",
    "transport",
  ])("takes a SvelteKit %s as its own entry point", (role) => {
    const symbol = at("sveltekitExport", { extKind: `framework:sveltekit:${role}` })
    const md = project([changed(symbol, { logicChanged: true })], {
      symbols: [symbol, target],
      dependencies: [callDependency(symbol, target)],
    })
    expect(impactOf(md, symbol)).toContain("**Entry points**: itself")
  })
})

describe("how an entry point is written, and a walk cut short", () => {
  const target = symbolAt("src/lib/orders.ts", "placeOrder", 1)
  const nextRoute = (file: string) =>
    symbolAt(file, "POST", 3, {
      extKind: "framework:next:route",
      derivedBy: ["framework:next:route:POST"],
    })
  const expressRoute = (file: string, router: string, path: string, line = 3) =>
    symbolAt(file, `${router}__get__${path.replaceAll("/", "$")}__d0`, line, {
      extKind: "framework:express:route",
      derivedBy: [`framework:express:route:${router}.get`, `path-literal:${path}`],
    })
  const loader = (file: string) =>
    symbolAt(file, "loader", 3, { extKind: "framework:react-router:loader" })
  const orders = nextRoute("app/api/orders/route.ts")
  const others = [symbolAt("src/a.ts", "first", 1), symbolAt("src/b.ts", "second", 1)]
  const threeRows = (head: CallGraph) =>
    project(
      [target, ...others].map((symbol) => changed(symbol, { logicChanged: true })),
      head,
    )

  it.each<[string, readonly [IRSymbol, IRSymbol], readonly [string, string]]>([
    [
      "the label a Slice is headed by, which tells two handlers of one name apart",
      [orders, nextRoute("app/api/users/route.ts")],
      ["`POST /api/orders`", "`POST /api/users`"],
    ],
    [
      "its method and path, for a registration whose Symbol's name is made up",
      [expressRoute("src/app.ts", "app", "/a"), expressRoute("src/app.ts", "app", "/b", 9)],
      ["`GET /a`", "`GET /b`"],
    ],
    [
      "its label and the fewest path segments that tell its file apart, where another is written alike",
      [
        expressRoute("src/orders/api.ts", "router", "/"),
        expressRoute("src/users/api.ts", "router", "/"),
      ],
      ["`GET /` (`orders/api.ts`)", "`GET /` (`users/api.ts`)"],
    ],
    [
      "its label, file and line, where another in its file is written alike",
      [expressRoute("src/api.ts", "orders", "/"), expressRoute("src/api.ts", "users", "/", 9)],
      ["`GET /` (`api.ts:3`)", "`GET /` (`api.ts:9`)"],
    ],
    [
      "its Symbol's name and file, where it has no label and shares the name",
      [loader("app/routes/orders.tsx"), loader("app/routes/users.tsx")],
      ["`loader` (`orders.tsx`)", "`loader` (`users.tsx`)"],
    ],
    [
      "its Symbol's name alone, where it has no label and no other is written alike",
      [loader("app/routes/orders.tsx"), symbolAt("src/cli.ts", "main", 1)],
      ["`loader`", "`main`"],
    ],
    [
      "no file for a name only a labelled handler shares",
      [orders, symbolAt("src/client.ts", "POST", 1)],
      ["`POST /api/orders`", "`POST`"],
    ],
  ])("writes %s", (_, entries, [first, second]) => {
    const md = threeRows({
      symbols: [target, ...entries, ...others],
      dependencies: entries.map((entry) => callDependency(entry, target)),
    })
    expect(impactOf(md, target)).toContain(`**Entry points**: ${first}, ${second}`)
    expect(overviewRowOf(md, target)).toContain(` | ${first} +1 |`)
  })

  const chain = Array.from({ length: 10_005 }, (_, n) =>
    symbolAt(`src/chain/${n}.ts`, `link${n}`, 1, { visibility: "internal" }),
  )
  const chainEdges = chain.map((link, n) =>
    callDependency(link, n === 0 ? target : (chain[n - 1] as IRSymbol)),
  )

  it("says where the walk stopped at its limit, after the entry points it found", () => {
    const md = threeRows({
      symbols: [target, orders, ...chain, ...others],
      dependencies: [callDependency(orders, target), ...chainEdges],
    })
    expect(impactOf(md, target)).toContain(
      "**Entry points**: `POST /api/orders` (the walk stopped at 10,000 Symbols)",
    )
    expect(overviewRowOf(md, target)).toContain("| `POST /api/orders` (partial) |")
  })

  it("says it found none before the walk stopped, rather than leaving the line out", () => {
    const md = threeRows({ symbols: [target, ...chain, ...others], dependencies: chainEdges })
    expect(impactOf(md, target)).toContain(
      "**Entry points**: none found (the walk stopped at 10,000 Symbols)",
    )
    expect(overviewRowOf(md, target)).toContain("| none found (partial) |")
  })
})

describe("the overview table", () => {
  const THREE: SymbolChange[] = [
    changed(helper, { logicChanged: true }),
    changed(handler, { apiChanged: true }),
    changed(formatter, { confidenceChanged: true }, { confidence: "medium" }),
  ]

  it("lists each changed Symbol once, by section, with its counts, callers and entry points", () => {
    const md = project([
      changed(helper, {
        logicChanged: true,
        rules: {
          added: [{ type: "guard", line: 2, condition: "x < 0" }],
          removed: [],
          modified: [],
        },
        calls: {
          added: [{ target: "Math.round", line: 3, resolved: null }],
          removed: [{ target: "Math.floor", line: 3, resolved: null }],
          modified: [],
        },
      }),
      ...THREE.slice(1),
      { status: "added", symbol: exported },
    ])
    expect(sectionOf(md, "## 📋 Overview")).toEqual([
      "## 📋 Overview",
      "",
      "|  | Symbol | File | Rules | Effects | Calls | Callers | Entry points |",
      "|---|---|---|---|---|---|---|---|",
      "| ⚠ | `InvoiceController.create` | `src/invoice.controller.ts:10` |  |  |  | — | itself |",
      "| 🔧 | `roundCents` | `src/money.ts:1` | +1 |  | +1 −1 | 2 (2 files) | `@Post InvoiceController.create` +1 |",
      "| 🎚 | `formatTotal` | `src/format.ts:3` |  |  |  | 1 (1 file) | `printInvoice` |",
      "",
    ])
  })

  it.each<[string, CallGraph | null]>([
    ["without the head's call graph", null],
    ["for a head that resolved no call", { symbols: HEAD.symbols, dependencies: [] }],
  ])("leaves out the callers and entry points %s", (_, head) => {
    expect(sectionOf(project(THREE, head), "## 📋 Overview").slice(2, 4)).toEqual([
      "|  | Symbol | File | Rules | Effects | Calls |",
      "|---|---|---|---|---|---|",
    ])
  })

  it("rows a moved pair whose logic a rename alone changed with the moves", () => {
    const moved = movedChanged(symbolAt("src/cents.ts", "roundCents", 1), helper, {
      logicChanged: true,
      syntaxChanged: true,
      logicRenames: [{ kind: "symbol", from: "toCents", to: "asCents" }],
    })
    const rows = sectionOf(project([...THREE.slice(1), moved]), "## 📋 Overview").slice(4, 7)
    expect(rows.map((row) => row.split(" | ").slice(0, 2).join(" | "))).toEqual([
      "| ⚠ | `InvoiceController.create`",
      "| 🔀 | `roundCents`",
      "| 🎚 | `formatTotal`",
    ])
  })

  it("names the section each row comes from when emoji are off", () => {
    const moved = movedChanged(symbolAt("src/cents.ts", "roundCents", 1), helper, {
      syntaxChanged: true,
    })
    const md = projectDiff(makeDiff({ symbols: [...THREE, moved] }), { emoji: false })
    const rows = sectionOf(md, "## Overview").slice(4, 8)
    expect(rows.map((row) => row.split(" | ").slice(0, 2).join(" | "))).toEqual([
      "| API changes | `InvoiceController.create`",
      "| Logic changes | `roundCents`",
      "| Moved + Changed | `roundCents`",
      "| Confidence changes | `formatTotal`",
    ])
  })

  it("is left out for fewer than three entries, whose headings say as much", () => {
    expect(project(THREE.slice(0, 2))).not.toContain("## 📋 Overview")
  })

  it("comes first, and is the first section a size cap leaves out, named in the note", () => {
    const md = project(THREE)
    expect(md.indexOf("## 📋 Overview")).toBeLessThan(md.indexOf("## 🔧 Logic changes"))
    const capped = projectDiff(makeDiff({ symbols: THREE }), {
      head: HEAD,
      maxBytes: Buffer.byteLength(md, "utf8") - 10,
    })
    expect(capped).not.toContain("## 📋 Overview")
    expect(capped).toContain("## 🔧 Logic changes")
    expect(capped).toContain("**1 section was omitted** to keep this report within")
    expect(capped).toContain(": 📋 Overview.")
  })
})
