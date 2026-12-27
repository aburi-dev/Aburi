import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { astroFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("astro-scan")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [astroFrameworkPlugin] }

const PREFIX = "framework:astro:"

const SITE = JSON.stringify({ name: "site", dependencies: { astro: "^7.0.0" } })

interface Read {
  /** The role, then what `derivedBy` shows for it. */
  readonly role: string | null
  readonly shows: readonly string[]
  readonly middleware?: readonly string[]
}

const routeOf = ({ method, path, fallback }: NonNullable<IRSymbol["routes"]>[number]) =>
  `${method} ${path}${fallback === true ? " (fallback)" : ""}`

async function scanned(files: Record<string, string>, manifest = "package.json") {
  await workspace.writeSource(manifest, SITE)
  for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
  const { ir } = await scanWith(workspace.root, LINEUP)
  const find = (file: string, name: string) =>
    ir.symbols.find((s) => s.source.file === file && s.name === name)
  return {
    read: (file: string, name: string): Read | null => {
      const symbol = find(file, name)
      if (symbol === undefined) return null
      return {
        role: symbol.extKind?.replace(PREFIX, "") ?? null,
        shows: frameworkEntries(symbol, PREFIX).map((entry) => entry.replace(PREFIX, "")),
        ...(symbol.middleware === undefined ? {} : { middleware: symbol.middleware }),
      }
    },
    calls: (file: string, name: string) =>
      find(file, name)?.calls.map(({ target }) => target) ?? [],
    reaches: (file: string, name: string) =>
      find(file, name)?.calls.flatMap(({ resolved }) => resolved ?? []) ?? [],
    serves: (file?: string) =>
      ir.symbols
        .filter((symbol) => file === undefined || symbol.source.file === file)
        .flatMap(({ name, routes }) => (routes ?? []).map((route) => `${name}: ${routeOf(route)}`)),
  }
}

describe("an endpoint", () => {
  const FILE = "src/pages/api/items/[id].ts"

  it("serves each method it exports at its file's path, ALL the ones it does not name", async () => {
    const { read, calls, serves } = await scanned({
      [FILE]: [
        'import type { APIRoute } from "astro"',
        'import { wipe } from "../../../lib/items"',
        "export const prerender = false",
        "export function getStaticPaths() { return [] }",
        "export const GET: APIRoute = async ({ params }) => new Response(await show(params.id))",
        "export async function POST({ request }) { return new Response(await add(request)) }",
        "export const PUT = withAuth(async ({ request }) => new Response(await change(request)))",
        "export const PATCH = wipe",
        "async function remove() { return new Response(null, { status: 204 }) }",
        "export { remove as DELETE, remove as OPTIONS }",
        "export const ALL: APIRoute = () => new Response(null, { status: 405 })",
        "export const helper = () => 1",
        "",
      ].join("\n"),
    })
    const route = "route-path:/api/items/[id]"

    expect(read(FILE, "GET")).toEqual({ role: "endpoint", shows: ["endpoint:GET", route] })
    expect(read(FILE, "PUT")).toEqual({
      role: "endpoint",
      shows: ["endpoint:PUT", route],
      middleware: ["withAuth(…)"],
    })
    expect(read(FILE, "remove")).toEqual({
      role: "endpoint",
      shows: ["endpoint:DELETE", "endpoint:OPTIONS", route],
    })
    expect(read(FILE, "getStaticPaths")).toEqual({
      role: "static-paths",
      shows: ["static-paths", route],
    })
    expect(read(FILE, "prerender")).toEqual({
      role: "page-option",
      shows: ["page-option:prerender", route],
    })
    expect(read(FILE, "helper")).toEqual({ role: null, shows: [] })
    expect(calls(FILE, "PATCH")).toEqual(["wipe"])
    expect(serves(FILE)).toEqual([
      "ALL: * /api/items/{id} (fallback)",
      "GET: GET /api/items/{id}",
      "PATCH: PATCH /api/items/{id}",
      "POST: POST /api/items/{id}",
      "PUT: PUT /api/items/{id}",
      "remove: DELETE /api/items/{id}",
      "remove: OPTIONS /api/items/{id}",
    ])
  })

  it.each([
    ["src/pages/index.ts", "/", "/"],
    ["src/pages/feed.xml.js", "/feed.xml", "/feed.xml"],
    ["src/pages/blog/index.json.ts", "/blog/index.json", "/blog/index.json"],
    [
      "src/pages/.well-known/security.txt.ts",
      "/.well-known/security.txt",
      "/.well-known/security.txt",
    ],
    ["src/pages/files/[...path].ts", "/files/[...path]", "/files/{path...}"],
    ["src/pages/[lang]/about.ts", "/[lang]/about", "/{lang}/about"],
  ])("in %s is at %s", async (file, shown, served) => {
    const { read, serves } = await scanned({ [file]: "export const GET = () => new Response()\n" })

    expect(read(file, "GET")?.shows).toContain(`route-path:${shown}`)
    expect(serves()).toEqual([`GET: GET ${served}`])
  })

  it.each([
    ["a parameter beside text", "src/pages/items/[id].json.ts", "/items/[id].json"],
    ["a rest parameter ahead of a segment", "src/pages/[...lang]/about.ts", "/[...lang]/about"],
  ])("in a path that holds %s says it and declares no route", async (_label, file, shown) => {
    const { read, serves } = await scanned({ [file]: "export const GET = () => new Response()\n" })

    expect(read(file, "GET")).toEqual({
      role: "endpoint",
      shows: ["endpoint:GET", `route-path:${shown}`],
    })
    expect(serves()).toEqual([])
  })

  it.each([
    ["a name that opens with an underscore", "src/pages/api/_shared.ts"],
    ["a directory that does", "src/pages/_lib/items.ts"],
    ["a hidden directory", "src/pages/.drafts/items.ts"],
    ["another extension", "src/pages/items.mts"],
    ["another directory", "src/lib/pages/items.ts"],
  ])("is none in a module with %s", async (_label, file) => {
    const { read, serves } = await scanned({ [file]: "export const GET = () => new Response()\n" })

    expect(read(file, "GET")).toEqual({ role: null, shows: [] })
    expect(serves()).toEqual([])
  })

  it("is each method a call hands back several of", async () => {
    const { serves } = await scanned({
      "src/pages/auth.ts": "export const { GET, POST } = createHandlers()\n",
    })

    expect(serves()).toEqual(["GET: GET /auth", "POST: POST /auth"])
  })

  it("is found from the directory of its own package", async () => {
    const { serves } = await scanned(
      { "apps/site/src/pages/health.ts": "export const GET = () => new Response()\n" },
      "apps/site/package.json",
    )

    expect(serves()).toEqual(["GET: GET /health"])
  })
})

describe("the site's middleware", () => {
  const FILE = "src/middleware.ts"

  it("is the onRequest export, by what sequence runs in it, in order", async () => {
    const index = "src/middleware/index.ts"
    const auth = "src/middleware/auth.ts"
    const { read, calls, reaches } = await scanned({
      [index]: [
        'import { defineMiddleware, sequence } from "astro:middleware"',
        'import { auth } from "./auth"',
        "const log = defineMiddleware(async (context, next) => { trace(context.url); return next() })",
        "export const onRequest = sequence(log, sequence(auth, locale()), ...extra)",
        "",
      ].join("\n"),
      [auth]: [
        'import { defineMiddleware } from "astro:middleware"',
        "export const auth = defineMiddleware((context, next) => {",
        '  if (!context.locals.user) return context.redirect("/login")',
        "  return next()",
        "})",
        "",
      ].join("\n"),
    })

    expect(read(index, "onRequest")).toEqual({
      role: "middleware",
      shows: ["middleware"],
      middleware: ["log", "auth", "locale()", "...extra"],
    })
    expect(reaches(index, "onRequest")).toEqual([`ts:${index}#log`, `ts:${auth}#auth`])
    expect(calls(index, "onRequest")).toContain("extra")
    const defined = {
      role: "middleware-definition",
      shows: ["middleware-definition:defineMiddleware"],
    }
    expect(read(index, "log")).toEqual(defined)
    expect(read(auth, "auth")).toEqual(defined)
  })

  it.each([
    ["a function", "export async function onRequest(context, next) { return next() }"],
    [
      "a typed arrow",
      'import type { MiddlewareHandler } from "astro"\nexport const onRequest: MiddlewareHandler = (context, next) => next()',
    ],
    [
      "one `defineMiddleware` is handed",
      'import { defineMiddleware } from "astro:middleware"\nexport const onRequest = defineMiddleware((context, next) => next())',
    ],
  ])("is the onRequest export that is %s", async (_label, source) => {
    const { read } = await scanned({ [FILE]: `${source}\n` })

    expect(read(FILE, "onRequest")).toEqual({ role: "middleware", shows: ["middleware"] })
  })

  it.each([
    ["made by a call", 'withAuth({ paths: ["/admin"] })', ['withAuth({ paths: ["/admin"] })'], []],
    [
      "wrapped before `defineMiddleware` is handed it",
      'defineMiddleware(withAuth(guard, { role: "admin" }))',
      ['withAuth(guard, { role: "admin" })'],
      ["guard"],
    ],
    ["a sequence held under a name", "running", ["log", "guard"], ["running", "log", "guard"]],
  ])("names what an onRequest %s goes through", async (_label, value, middleware, called) => {
    const { read, calls } = await scanned({
      [FILE]: [
        'import { defineMiddleware, sequence } from "astro:middleware"',
        'import { guard, log, withAuth } from "@site/auth"',
        "const running = sequence(log, guard)",
        `export const onRequest = ${value}`,
        "",
      ].join("\n"),
    })

    expect(read(FILE, "onRequest")).toEqual({
      role: "middleware",
      shows: ["middleware"],
      middleware,
    })
    expect(calls(FILE, "onRequest")).toEqual(expect.arrayContaining(called))
  })

  it("is what a composition typed as Astro's runs", async () => {
    const guards = "src/lib/guards.ts"
    const { read, calls } = await scanned({
      [guards]: [
        'import { sequence } from "astro:middleware"',
        'import type { MiddlewareHandler } from "astro"',
        'import { auth, log } from "./handlers"',
        "export const guards: MiddlewareHandler = sequence(log, auth)",
        "",
      ].join("\n"),
    })

    expect(read(guards, "guards")).toEqual({
      role: "middleware-definition",
      shows: ["middleware-definition:sequence"],
      middleware: ["log", "auth"],
    })
    expect(calls(guards, "guards")).toEqual(["sequence", "log", "auth"])
  })

  it("calls the function it is handed by name", async () => {
    const { calls } = await scanned({
      [FILE]: 'import { guard } from "./guard"\nexport const onRequest = guard\n',
    })

    expect(calls(FILE, "onRequest")).toEqual(["guard"])
  })

  it.each([
    [
      "typed as Astro's",
      'import type { MiddlewareHandler } from "astro"\nexport const guard: MiddlewareHandler = async (context, next) => next()',
      ["middleware-definition:MiddlewareHandler"],
    ],
    [
      "made by a call and typed as Astro's",
      'import type { MiddlewareHandler } from "astro"\nexport const guard: MiddlewareHandler = protect("/admin")',
      ["middleware-definition:MiddlewareHandler"],
    ],
    [
      "typed by what it takes",
      'import type { APIContext, MiddlewareNext } from "astro"\nexport function guard(context: APIContext, next: MiddlewareNext) { return next() }',
      ["middleware-definition:APIContext"],
    ],
    [
      "made through a namespace",
      'import * as astro from "astro/middleware"\nexport const guard = astro.defineMiddleware((context, next) => next())',
      ["middleware-definition:astro.defineMiddleware"],
    ],
  ])("is defined in another module by one %s", async (_label, source, shows) => {
    const { read } = await scanned({ "src/lib/guard.ts": `${source}\n` })

    expect(read("src/lib/guard.ts", "guard")).toEqual({ role: "middleware-definition", shows })
  })

  it.each([
    [
      "an onRequest of another module",
      "src/lib/middleware.ts",
      "export const onRequest = (context, next) => next()",
      "onRequest",
    ],
    [
      "another package's defineMiddleware",
      "src/lib/guard.ts",
      'import { APIContext } from "astro"\nimport { defineMiddleware } from "h3"\nexport const guard = defineMiddleware(() => {})',
      "guard",
    ],
    [
      "a function that takes the context alone",
      "src/lib/guard.ts",
      'import type { APIContext } from "astro"\nexport function guard(context: APIContext) { return context.locals.user }',
      "guard",
    ],
  ])("is not %s", async (_label, file, source, name) => {
    const { read } = await scanned({ [file]: `${source}\n` })

    expect(read(file, name)).toEqual({ role: null, shows: [] })
  })
})

describe("the site's actions", () => {
  const FILE = "src/actions/index.ts"

  it("are what the server export holds, each served under the keys down to it", async () => {
    const { read, serves, reaches } = await scanned({
      [FILE]: [
        'import { defineAction } from "astro:actions"',
        'import { audited } from "../lib/audited"',
        'import { publish } from "../lib/publish"',
        "async function createUser(input) { return db.insert(input) }",
        "const remove = defineAction({ handler: async ({ id }) => drop(id) })",
        "const comments = { add: defineAction({ handler: async (input) => post(input) }) }",
        "const shared = { ping: defineAction({ handler: () => 1 }) }",
        "export const server = {",
        '  login: defineAction({ accept: "form", handler: async (input) => signIn(input) }),',
        '  user: { create: defineAction({ handler: createUser }), "sign.out": defineAction({ handler: () => 1 }) },',
        "  publish: defineAction({ handler: publish }),",
        "  audited: audited(defineAction({ handler: () => 1 })),",
        "  remove,",
        "  comments,",
        "  ...shared,",
        "}",
        "",
      ].join("\n"),
      "src/lib/publish.ts": "export async function publish(input) { return send(input) }\n",
    })

    expect(read(FILE, "server")).toEqual({
      role: "actions",
      shows: [
        "actions",
        "action:login",
        "action:user.create",
        "action:user.sign%2Eout",
        "action:publish",
        "action:audited",
        "action:remove",
        "action:comments.add",
        "action:ping",
      ],
      middleware: ["audited:audited(…)"],
    })
    expect(read(FILE, "remove")).toEqual({ role: "action", shows: ["action"] })
    expect(read(FILE, "comments")).toEqual({ role: "actions", shows: ["actions", "action:add"] })
    expect(serves().sort()).toEqual([
      "createUser: POST /_actions/user.create",
      "publish: POST /_actions/publish",
      "remove: POST /_actions/remove",
      "server: POST /_actions/audited",
      "server: POST /_actions/comments.add",
      "server: POST /_actions/login",
      "server: POST /_actions/ping",
      "server: POST /_actions/user.sign%2Eout",
    ])
    expect(reaches(FILE, "server")).toEqual(
      expect.arrayContaining([
        `ts:${FILE}#createUser`,
        `ts:${FILE}#remove`,
        `ts:${FILE}#comments`,
        "ts:src/lib/publish.ts#publish",
      ]),
    )
  })

  it("name the wrappers each goes through, ordered by the action, whatever the object's order", async () => {
    const { read, calls } = await scanned({
      [FILE]: [
        'import { defineAction } from "astro:actions"',
        'import { limited, publish, withUser } from "../lib/guards"',
        'const like = defineAction({ handler: withUser(async () => 1, { role: "admin" }) })',
        "export const server = {",
        "  save: limited(defineAction({ handler: async () => 1 }), { max: 5 }),",
        "  post: { drop: defineAction({ handler: withUser(publish) }) },",
        "  like,",
        "}",
        "",
      ].join("\n"),
    })

    expect(read(FILE, "server")?.middleware).toEqual([
      "post.drop:withUser(publish)",
      "save:limited(…, { max: 5 })",
    ])
    expect(calls(FILE, "server")).toContain("publish")
    expect(read(FILE, "like")?.middleware).toEqual(['withUser(…, { role: "admin" })'])
  })

  it.each([
    [
      "around its defineAction",
      'withUser(defineAction({ handler: async () => 1 }), { role: "admin" })',
      ['withUser(…, { role: "admin" })'],
      [],
      "server",
    ],
    [
      "around it and around its handler",
      "limited({ max: 5 })(withUser(defineAction({ handler: logged(publish) })))",
      ["limited({ max: 5 })(…)", "withUser(…)", "logged(publish)"],
      ["publish"],
      "publish",
    ],
    [
      "handed another function beside the handler",
      "defineAction({ handler: logged(async () => 1, publish) })",
      ["logged(…, publish)"],
      ["publish"],
      "server",
    ],
  ])(
    "name the wrappers one goes through, in a const or in place: %s",
    async (_label, made, wrappers, handed, answering) => {
      const { read, calls, serves } = await scanned({
        [FILE]: [
          'import { defineAction } from "astro:actions"',
          'import { limited, logged, publish, withUser } from "../lib/guards"',
          `const save = ${made}`,
          `export const server = { save, drop: ${made} }`,
          "",
        ].join("\n"),
        "src/lib/guards.ts": "export async function publish(input) { return send(input) }\n",
      })

      expect(read(FILE, "save")).toEqual({
        role: "action",
        shows: ["action"],
        middleware: wrappers,
      })
      expect(calls(FILE, "save")).toEqual(expect.arrayContaining(handed))
      expect(read(FILE, "server")?.middleware).toEqual(wrappers.map((name) => `drop:${name}`))
      expect(serves().sort()).toEqual(
        [`${answering}: POST /_actions/drop`, "save: POST /_actions/save"].sort(),
      )
    },
  )

  it("another module keeps are named by the server export, whose routes do not say them", async () => {
    const user = "src/actions/user.ts"
    const { read, serves, reaches } = await scanned({
      "src/actions.ts": [
        'import * as posts from "./actions/posts"',
        'import { like, user } from "./actions/user"',
        "export const server = { user, like, ...posts, [key]: like }",
        "",
      ].join("\n"),
      [user]: [
        'import { defineAction } from "astro:actions"',
        "export const user = { rename: defineAction({ handler: rename }) }",
        "export const like = defineAction({ handler: addLike })",
        "async function rename(input) { return db.update(input) }",
        "async function addLike(input) { return db.insert(input) }",
        "",
      ].join("\n"),
    })

    expect(read("src/actions.ts", "server")).toEqual({
      role: "actions",
      shows: ["actions", "action:user", "action:like", "action:...posts", "action:<computed>"],
    })
    expect(reaches("src/actions.ts", "server")).toEqual([
      `ts:${user}#user`,
      `ts:${user}#like`,
      `ts:${user}#like`,
    ])
    expect(read(user, "user")).toEqual({ role: "actions", shows: ["actions", "action:rename"] })
    expect(read(user, "like")).toEqual({ role: "action", shows: ["action"] })
    expect(reaches(user, "like")).toEqual([`ts:${user}#addLike`])
    expect(serves()).toEqual([])
  })

  it.each([
    [
      "an object that holds no action",
      'import { ActionError } from "astro:actions"\nexport const limits = { login: seconds(60) }',
      "limits",
    ],
    ["a server export of another module", "export const server = { port: listen() }", "server"],
  ])("are not %s", async (_label, source, name) => {
    const { read } = await scanned({ "src/lib/config.ts": `${source}\n` })

    expect(read("src/lib/config.ts", name)).toEqual({ role: null, shows: [] })
  })

  it("follow no binding that refers back to itself", async () => {
    const { read } = await scanned({
      "src/actions.ts": [
        "const a = { ...b, one: act() }",
        "const b = { ...a, two: act() }",
        "export const server = { ...a, self: server }",
        "",
      ].join("\n"),
    })

    expect(read("src/actions.ts", "server")?.shows).toEqual([
      "actions",
      "action:...a",
      "action:two",
      "action:one",
      "action:self",
    ])
  })
})
