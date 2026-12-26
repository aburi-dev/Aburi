import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { component, frameworkEntries, useScratchWorkspace } from "@aburi/test-support"
import type { Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { svelteKitFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("sveltekit-scan")

const LINEUP = { languages: [langTypescriptPlugin], frameworks: [svelteKitFrameworkPlugin] }

const PREFIX = "framework:sveltekit:"

interface Read {
  readonly extKind: string | null
  readonly derivedBy: readonly string[]
  readonly middleware?: readonly string[]
}

function readOf(symbol: IRSymbol): Read {
  return {
    extKind: symbol.extKind,
    derivedBy: frameworkEntries(symbol, PREFIX),
    ...(symbol.middleware === undefined ? {} : { middleware: symbol.middleware }),
  }
}

const callsOf = (symbol: IRSymbol | undefined) =>
  symbol?.calls.map(({ target, line }) => `${target}@${line}`) ?? []

async function scanned(files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
  const { ir } = await scanWith(workspace.root, LINEUP)
  const find = (file: string, name: string) =>
    ir.symbols.find((s) => s.source.file === file && s.name === name)
  return Object.assign(
    (file: string, name: string): Read | null => {
      const symbol = find(file, name)
      return symbol === undefined ? null : readOf(symbol)
    },
    {
      calls: (file: string, name: string) => callsOf(find(file, name)),
      serves: (file: string) =>
        ir.symbols
          .filter((symbol) => symbol.source.file === file)
          .flatMap(({ name, routes }) =>
            (routes ?? []).map(
              ({ method, path, fallback }) =>
                `${name}: ${method} ${path}${fallback === true ? " (fallback)" : ""}`,
            ),
          ),
    },
  )
}

const role = (extKind: string, derivedBy: string[], more: Partial<Read> = {}): Read => ({
  extKind: `${PREFIX}${extKind}`,
  derivedBy: derivedBy.map((entry) =>
    entry.startsWith("route-path:") ? entry : `${PREFIX}${entry}`,
  ),
  ...more,
})

const SVELTEKIT_APP = JSON.stringify({
  name: "app",
  devDependencies: { "@sveltejs/kit": "^2.40.0", svelte: "^5.0.0" },
})

const ENDPOINT = [
  'import { error, json } from "@sveltejs/kit"',
  'import type { RequestHandler } from "./$types"',
  "",
  "export const prerender = false",
  "export const GET: RequestHandler = async ({ params }) => json(await find(params.id))",
  "export async function POST({ request }) { return json(await request.json()) }",
  "async function remove() { return new Response(null, { status: 204 }) }",
  "export { remove as DELETE, remove as PATCH }",
  "export const fallback: RequestHandler = () => error(405)",
  "export function entries() { return [{ id: '1' }] }",
  "export function helper() { return 1 }",
].join("\n")

const PAGE_SERVER = [
  'import { fail, redirect } from "@sveltejs/kit"',
  'import type { Actions, PageServerLoad } from "./$types"',
  "",
  "export const ssr = true",
  "export const load: PageServerLoad = async ({ params, locals }) => {",
  '  if (!locals.user) redirect(303, "/login")',
  "  return { post: await findPost(params.slug) }",
  "}",
  "async function publish({ request }) { return { ok: true } }",
  "const archive = { run: async () => null }",
  "const shared = { ping: async () => null }",
  "",
  "export const actions = {",
  "  default: async ({ request }) => fail(400),",
  "  async rename({ request }) { return null },",
  "  publish,",
  '  "move-to": archive.run,',
  "  ...shared,",
  "} satisfies Actions",
].join("\n")

const SERVER_HOOKS = [
  'import { sequence } from "@sveltejs/kit/hooks"',
  'import type { Handle, HandleServerError } from "@sveltejs/kit"',
  'import { authenticate } from "$lib/server/auth"',
  "",
  "const logging: Handle = async ({ event, resolve }) => resolve(event)",
  "export const handle = sequence(authenticate, logging)",
  "export const handleFetch = async ({ request, fetch }) => fetch(request)",
  "export const handleError: HandleServerError = ({ error }) => ({ message: String(error) })",
  "export async function init() {}",
].join("\n")

describe("scan — the modules of a SvelteKit app", () => {
  it("files a +server module's handlers, page options and entries", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/api/items/[id]/+server.ts": ENDPOINT,
    })
    const at = (name: string) => read("src/routes/api/items/[id]/+server.ts", name)
    const path = "route-path:/api/items/[id]"

    expect(at("GET")).toEqual(role("endpoint", ["endpoint:GET", path]))
    expect(at("POST")).toEqual(role("endpoint", ["endpoint:POST", path]))
    expect(at("remove")).toEqual(role("endpoint", ["endpoint:DELETE", "endpoint:PATCH", path]))
    expect(at("fallback")).toEqual(role("endpoint", ["endpoint:fallback", path]))
    expect(at("prerender")).toEqual(role("page-option", ["page-option:prerender", path]))
    expect(at("entries")).toEqual(role("entries", ["entries", path]))
    expect(at("helper")?.extKind).toBeNull()
  })

  it("declares the endpoint each handler of a +server module serves, under each verb it is exported as", async () => {
    const file = "src/routes/api/items/[id]/+server.ts"
    const read = await scanned({ "package.json": SVELTEKIT_APP, [file]: ENDPOINT })
    expect(read.serves(file)).toEqual([
      "GET: GET /api/items/{id}",
      "POST: POST /api/items/{id}",
      "fallback: * /api/items/{id} (fallback)",
      "remove: DELETE /api/items/{id}",
      "remove: PATCH /api/items/{id}",
    ])
  })

  it.each([
    ["+server.ts", ["/"]],
    ["(app)/health/+server.ts", ["/health"]],
    ["[[lang]]/feed/+server.ts", ["/feed", "/{lang}/feed"]],
    ["files/[...path]/+server.ts", ["/files/{path...}"]],
    ["fruit/[page=fruit]/+server.ts", ["/fruit/{page}"]],
    ["[x+2e]well-known/acme/+server.ts", ["/.well-known/acme"]],
    ["[...path]/raw/+server.ts", []],
    ["post-[id]/+server.ts", []],
    ["about/+page.server.ts", []],
  ])("%s serves the paths %j", async (file, paths) => {
    const path = `src/routes/${file}`
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      [path]: "export async function GET() { return new Response() }",
    })
    expect(read.serves(path)).toEqual(paths.map((served) => `GET: GET ${served}`))
  })

  it("files a page's server load, its actions object and each action", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/(blog)/posts/[slug]/+page.server.ts": PAGE_SERVER,
    })
    const at = (name: string) => read("src/routes/(blog)/posts/[slug]/+page.server.ts", name)
    const path = "route-path:/posts/[slug]"

    expect(at("load")).toEqual(role("page-server-load", ["page-server-load", path]))
    expect(at("ssr")).toEqual(role("page-option", ["page-option:ssr", path]))
    expect(at("actions")).toEqual(
      role("actions", [
        "actions",
        "action:default",
        "action:rename",
        "action:publish",
        "action:move-to",
        "action:ping",
        path,
      ]),
    )
    expect(read.calls("src/routes/(blog)/posts/[slug]/+page.server.ts", "actions")).toEqual([
      "publish@16",
      "archive.run@17",
      "shared@18",
    ])
    expect(at("actions.default")).toEqual(role("action", ["action:default", path]))
    expect(at("actions.rename")).toEqual(role("action", ["action:rename", path]))
    expect(at("shared.ping")).toEqual(role("action", ["action:ping", path]))
    expect(at("publish")?.extKind).toBeNull()
    expect(at("archive.run")?.extKind).toBeNull()
  })

  it.each<[string, string, string]>([
    ["+page.ts", "page-load", "/"],
    ["+layout.ts", "layout-load", "/"],
    ["+layout.server.ts", "layout-server-load", "/"],
    ["settings/+page.js", "page-load", "/settings"],
  ])("files the load of %s as %s", async (file, extKind, path) => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      [`src/routes/${file}`]: "export const load = async () => ({ ok: true })",
    })
    expect(read(`src/routes/${file}`, "load")).toEqual(
      role(extKind, [extKind, `route-path:${path}`]),
    )
  })

  it("files the server hooks, naming the handles sequence() composes", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/hooks.server.ts": SERVER_HOOKS,
    })
    const at = (name: string) => read("src/hooks.server.ts", name)

    expect(at("handle")).toEqual(
      role("handle", ["handle"], { middleware: ["authenticate", "logging"] }),
    )
    expect(read.calls("src/hooks.server.ts", "handle")).toEqual([
      "sequence@6",
      "authenticate@6",
      "logging@6",
    ])
    expect(at("handleFetch")).toEqual(role("handle-fetch", ["handle-fetch"]))
    expect(at("handleError")).toEqual(role("handle-error", ["handle-error"]))
    expect(at("init")).toEqual(role("init", ["init"]))
    expect(at("logging")?.extKind).toBeNull()
  })

  it.each<[string, string, string, string]>([
    ["the client hooks", "src/hooks.client.ts", "handleError", "handle-error"],
    ["the client hooks", "src/hooks.client.ts", "init", "init"],
    ["SvelteKit 2's server hooks", "src/hooks.server.ts", "handleValidationError", "handle-error"],
    ["the universal hooks", "src/hooks.ts", "reroute", "reroute"],
    ["the server hooks as a directory", "src/hooks.server/index.ts", "handle", "handle"],
  ])("files %s' %s", async (_, file, name, extKind) => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      [file]: `export const ${name} = async (input: unknown) => input`,
    })
    expect(read(file, name)).toEqual(role(extKind, [extKind]))
  })

  it("files the universal hooks' transport, an object", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/hooks.ts": "export const transport = { Vector: { encode: (v) => v, decode: (v) => v } }",
    })
    expect(read("src/hooks.ts", "transport")).toEqual(role("transport", ["transport"]))
  })

  it.each<[string, string, string]>([
    [
      "sequence imported under another name",
      'import { sequence as chain } from "@sveltejs/kit/hooks"',
      "chain",
    ],
    [
      "sequence through a namespace",
      'import * as hooks from "@sveltejs/kit/hooks"',
      "hooks.sequence",
    ],
  ])("reads %s", async (_, importLine, callee) => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/hooks.server.ts": [importLine, `export const handle = ${callee}(first, second)`].join(
        "\n",
      ),
    })
    expect(read("src/hooks.server.ts", "handle")?.middleware).toEqual(["first", "second"])
  })

  it("names a sequence() of another module as the wrapper any call is", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/hooks.server.ts": [
        'import { sequence } from "./sequence"',
        "export const handle = sequence(first)",
      ].join("\n"),
    })
    expect(read("src/hooks.server.ts", "handle")).toEqual(
      role("handle", ["handle"], { middleware: ["sequence(first)"] }),
    )
    expect(read.calls("src/hooks.server.ts", "handle")).toEqual(["sequence@2", "first@2"])
  })

  it("reads what a binding of the module holds as the export initialised with it", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/a/+page.server.ts": [
        'import { fetchAll, remove, withUser } from "$lib/guards"',
        'const guardedLoad = withUser(fetchAll, { role: "admin" })',
        "const drop = withUser(remove)",
        "export const load = guardedLoad",
        "export const actions = { drop }",
      ].join("\n"),
      "src/hooks.server.ts": [
        'import { sequence } from "@sveltejs/kit/hooks"',
        'import { first, second } from "$lib/guards"',
        "const composed = sequence(first, second)",
        "export const handle = composed",
      ].join("\n"),
    })
    const page = "src/routes/a/+page.server.ts"
    expect(read(page, "load")?.middleware).toEqual(['withUser(fetchAll, { role: "admin" })'])
    expect(read.calls(page, "load")).toEqual(["fetchAll@2", "guardedLoad@4"])
    expect(read(page, "actions")?.middleware).toEqual(["drop:withUser(remove)"])
    expect(read.calls(page, "actions")).toEqual(["remove@3", "drop@5"])
    expect(read("src/hooks.server.ts", "handle")?.middleware).toEqual(["first", "second"])
  })

  it("names what a load, an endpoint and each action are wrapped in, an action under its name", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/a/+page.server.ts": [
        'import { audited, remove, withUser } from "$lib/guards"',
        'export const load = withUser(async () => ({}), { role: "admin" })',
        "const shared = { drop: withUser(remove) }",
        "export const actions = { save: audited(withUser(async () => null)), plain: async () => null, ...shared }",
      ].join("\n"),
      "src/routes/a/+server.ts": "export const GET = withUser(async () => new Response())",
    })
    const page = "src/routes/a/+page.server.ts"
    expect(read(page, "load")?.middleware).toEqual(['withUser(…, { role: "admin" })'])
    expect(read(page, "actions")?.middleware).toEqual([
      "drop:withUser(remove)",
      "save:audited(…)",
      "save:withUser(…)",
    ])
    expect(read("src/routes/a/+server.ts", "GET")?.middleware).toEqual(["withUser(…)"])
  })

  it("names the call that makes the actions, or some of them, from what it is handed", async () => {
    const actionsOf = async (written: string) => {
      const read = await scanned({
        "package.json": SVELTEKIT_APP,
        "src/routes/+page.server.ts": [
          'import { audited, guardActions, save } from "$lib/guards"',
          written,
        ].join("\n"),
      })
      return [
        read("src/routes/+page.server.ts", "actions")?.middleware,
        read.calls("src/routes/+page.server.ts", "actions"),
      ]
    }

    expect(
      await actionsOf('export const actions = guardActions({ save }, { role: "admin" })'),
    ).toEqual([['guardActions({ save }, { role: "admin" })'], ["guardActions@2"]])
    expect(
      await actionsOf(
        'export const actions = { drop: audited(save), ...guardActions({ save }, { role: "admin" }) }',
      ),
    ).toEqual([
      ['...guardActions({ save }, { role: "admin" })', "drop:audited(save)"],
      ["audited@2", "guardActions@2", "save@2"],
    ])
  })

  it("reads actions an export clause names", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/+page.server.ts": [
        "const formActions = { save: async () => null }",
        "export { formActions as actions }",
      ].join("\n"),
    })
    expect(read("src/routes/+page.server.ts", "formActions.save")).toEqual(
      role("action", ["action:save", "route-path:/"]),
    )
  })

  it("reads actions a binding of the module holds, and the objects of the module they spread", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/+page.server.ts": [
        "async function publish() { return null }",
        "const shared = { ping: async () => null }",
        "const acts = { save: async () => null, publish, ...shared, ...imported }",
        "export const actions = acts",
      ].join("\n"),
    })
    const at = (name: string) => read("src/routes/+page.server.ts", name)

    expect(at("actions")?.derivedBy).toEqual([
      `${PREFIX}actions`,
      `${PREFIX}action:save`,
      `${PREFIX}action:publish`,
      `${PREFIX}action:ping`,
      `${PREFIX}action:...imported`,
      "route-path:/",
    ])
    expect(read.calls("src/routes/+page.server.ts", "actions")).toEqual([
      "publish@3",
      "shared@3",
      "imported@3",
      "acts@4",
    ])
    expect(at("acts.save")).toEqual(role("action", ["action:save", "route-path:/"]))
    expect(at("shared.ping")).toEqual(role("action", ["action:ping", "route-path:/"]))
  })

  it.each<[string, string, string, string, string[]]>([
    [
      "an endpoint",
      "src/routes/orders/+server.ts",
      "async function wipe() { return new Response() }\nexport const DELETE = wipe",
      "DELETE",
      ["wipe@2"],
    ],
    [
      "a handle another module declares",
      "src/hooks.server.ts",
      'import { authenticate } from "./lib/auth"\nexport const handle = authenticate',
      "handle",
      ["authenticate@2"],
    ],
    [
      "a load a member path names",
      "src/routes/+page.server.ts",
      'import * as data from "./data"\nexport const load = data.loadPage',
      "load",
      ["data.loadPage@2"],
    ],
  ])(
    "calls the function %s is initialised with by name",
    async (_case, file, source, name, calls) => {
      const read = await scanned({ "package.json": SVELTEKIT_APP, [file]: source })
      expect(read.calls(file, name)).toEqual(calls)
    },
  )

  it("names the handles of a sequence() nested in one, and of a spread", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/hooks.server.ts": [
        'import { sequence } from "@sveltejs/kit/hooks"',
        "export const handle = sequence(sequence(first, second), ...rest)",
      ].join("\n"),
    })
    expect(read("src/hooks.server.ts", "handle")?.middleware).toEqual([
      "first",
      "second",
      "...rest",
    ])
    expect(read.calls("src/hooks.server.ts", "handle")).toEqual([
      "sequence@2",
      "sequence@2",
      "first@2",
      "second@2",
      "rest@2",
    ])
  })

  it("writes a ; in a route path or an action name as a URL writes it", async () => {
    const read = await scanned({
      "package.json": SVELTEKIT_APP,
      "src/routes/a[x+3b]b/+page.server.ts": [
        "async function publish() { return null }",
        'export const actions = { "c;d": publish }',
      ].join("\n"),
    })
    expect(read("src/routes/a[x+3b]b/+page.server.ts", "actions")?.derivedBy).toEqual([
      `${PREFIX}actions`,
      `${PREFIX}action:c%3Bd`,
      "route-path:/a%3Bb",
    ])
  })

  it.each<[string, string, string]>([
    [
      "an actions object outside +page.server",
      "src/routes/+page.ts",
      "export const actions = { save: async () => null }",
    ],
    [
      "an object of a +page.server module that is not its actions",
      "src/routes/+page.server.ts",
      "export const helpers = { save: async () => null }",
    ],
    [
      "a +server handler outside src/routes",
      "src/lib/+server.ts",
      "export const GET = async () => new Response()",
    ],
    [
      "a load of a module SvelteKit does not read",
      "src/routes/+page.server.tsx",
      "export const load = async () => ({})",
    ],
  ])("leaves alone %s", async (_, file, source) => {
    await workspace.writeSource("package.json", SVELTEKIT_APP)
    await workspace.writeSource(file, source)
    const { ir } = await scanWith(workspace.root, LINEUP)
    expect(ir.symbols.filter((symbol) => symbol.extKind !== null)).toEqual([])
  })

  it("routes each app of a monorepo from its own package", async () => {
    const read = await scanned({
      "pnpm-workspace.yaml": "packages:\n  - 'apps/*'\n",
      "package.json": JSON.stringify({ name: "root", private: true }),
      "apps/web/package.json": SVELTEKIT_APP,
      "apps/web/src/routes/shop/+page.server.ts": "export async function load() { return {} }",
    })
    expect(read("apps/web/src/routes/shop/+page.server.ts", "load")).toEqual(
      role("page-server-load", ["page-server-load", "route-path:/shop"]),
    )
  })

  it.each<[string, Record<string, string>, string, boolean]>([
    [
      "an app whose only package.json is above its Component's root",
      { "package.json": SVELTEKIT_APP },
      "apps/web",
      true,
    ],
    [
      "an app with a package.json of its own",
      {
        "package.json": JSON.stringify({ name: "workspace" }),
        "apps/web/package.json": SVELTEKIT_APP,
      },
      "apps",
      true,
    ],
    [
      "an app under a Component rooted inside its src directory",
      { "apps/web/package.json": SVELTEKIT_APP },
      "apps/web/src/routes",
      true,
    ],
    [
      "a directory named src above the Component's src directory",
      { "package.json": SVELTEKIT_APP },
      "apps/web/src/routes",
      false,
    ],
  ])("routes %s", async (_case, files, root, routed) => {
    for (const [path, content] of Object.entries(files)) await workspace.writeSource(path, content)
    await workspace.writeSource(
      "apps/web/src/routes/orders/+server.ts",
      "export async function GET() { return new Response() }",
    )
    const components = [
      component({ id: "web", name: "web", roots: [root], frameworks: ["sveltekit"] }),
    ]
    const { ir } = await scanWith(workspace.root, LINEUP, {}, { components })
    const get = ir.symbols.find((symbol) => symbol.name === "GET")
    expect(get?.extKind ?? null).toBe(routed ? `${PREFIX}endpoint` : null)
  })

  it("leaves a package that records another framework to its plugins", async () => {
    const read = await scanned({
      "package.json": JSON.stringify({ name: "app", dependencies: { next: "^15.0.0" } }),
      "src/routes/+page.server.ts": "export async function load() { return {} }",
    })
    expect(read("src/routes/+page.server.ts", "load")?.extKind).toBeNull()
  })
})
