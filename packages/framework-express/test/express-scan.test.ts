import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import {
  classifiedIn as classifiedInFile,
  frameworkClassification,
  frameworkEntries,
  GENERATED_SOURCE_CONFIG,
  GENERATED_SOURCE_TEST,
  generatedRun,
  useScratchWorkspace,
} from "@aburi/test-support"
import type { Config, IR, Symbol as IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { expressFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("express-scan")

async function scanWorkspace(config: Config = {}): Promise<IR> {
  const { ir } = await scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin], frameworks: [expressFrameworkPlugin] },
    config,
  )
  return ir
}

const EXPRESS = "framework:express:"

const classification = (symbol: IRSymbol) => frameworkClassification(symbol, EXPRESS)

const classifiedIn = (ir: IR, path: string) => classifiedInFile(ir, path, EXPRESS)

/**
 * The one call Symbol `source` produces. Throws when there is not exactly one, so an abstention
 * cannot pass because no call was extracted.
 */
async function oneCallIn(source: string, config: Config = {}): Promise<IRSymbol> {
  await workspace.writeSource("src/app.ts", source)
  const ir = await scanWorkspace(config)
  const calls = ir.symbols.filter((s) => s.source.file === "src/app.ts" && s.kind === "call")
  const [call] = calls
  if (call === undefined || calls.length > 1) {
    throw new Error(`expected one call Symbol, got: ${calls.map((s) => s.name)}`)
  }
  return call
}

/** The `classification` of the one call Symbol `source` produces, or `null` when it is unclassified. */
async function callIn(source: string, config: Config = {}): Promise<string | null> {
  const call = await oneCallIn(source, config)
  return call.extKind === null ? null : classification(call)
}

/** `callIn`, for a call whose Express entry must name it as its `call-statement:` entry does. */
async function namedCallIn(source: string): Promise<string | null> {
  const call = await oneCallIn(source)
  const [entry] = frameworkEntries(call, EXPRESS)
  const statement = call.derivedBy.find((tag) => tag.startsWith("call-statement:"))
  expect(entry?.replace(/^framework:express:[a-z-]+:/, "")).toBe(
    statement?.slice("call-statement:".length),
  )
  return classification(call)
}

const inExpressApp = (line: string) =>
  [`import express from "express"`, `const app = express()`, line].join("\n")

/** `classifiedIn` for a file declaring one const, `router`, initialised by `initializer`. */
async function routerIn(initializer: string): Promise<string[]> {
  await workspace.writeSource(
    "src/app.ts",
    [`import express from "express"`, `export const router = ${initializer}`].join("\n"),
  )
  return classifiedIn(await scanWorkspace(), "src/app.ts")
}

describe("scan — an Express app", () => {
  it("classifies its routers, routes, middleware, error middleware and mounts", async () => {
    await workspace.writeSource(
      "src/users.ts",
      [
        `import { Router } from "express"`,
        ``,
        `export const usersRouter = Router()`,
        ``,
        `usersRouter.get('/', (req, res) => { res.json([]) })`,
        `usersRouter.get('/:id', (req, res) => { res.json({ id: req.params.id }) })`,
        `usersRouter.post('/', (req, res) => { res.status(201).send() })`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/app.ts",
      [
        `import express from "express"`,
        `import { usersRouter } from "./users"`,
        ``,
        `const app = express()`,
        `const adminRouter = express.Router()`,
        ``,
        `app.use((req, res, next) => { next() })`,
        `app.use(logger)`,
        `app.use('/users', usersRouter)`,
        `app.use('/admin', adminRouter)`,
        `app.use((err, req, res, next) => { res.status(500).send(String(err)) })`,
        ``,
        `app.listen(3000)`,
      ].join("\n"),
    )

    const ir = await scanWorkspace()

    expect(classifiedIn(ir, "src/users.ts")).toEqual([
      "usersRouter framework:express:router high framework:express:router:Router",
      "usersRouter__get__$Zid__d0 framework:express:route high framework:express:route:usersRouter.get",
      "usersRouter__get__$__d0 framework:express:route high framework:express:route:usersRouter.get",
      "usersRouter__post__$__d0 framework:express:route high framework:express:route:usersRouter.post",
    ])
    expect(classifiedIn(ir, "src/app.ts")).toEqual([
      "adminRouter framework:express:router high framework:express:router:express.Router",
      "app__use__$admin__d0 framework:express:mount high framework:express:mount:app.use router-identifier",
      "app__use__$users__d0 framework:express:mount medium framework:express:mount:app.use router-identifier",
      "app__use__d0 framework:express:middleware high framework:express:middleware:app.use arity-3",
      "app__use__d1 framework:express:error-middleware high framework:express:error-middleware:app.use arity-4",
      "app__use__logger__d0 framework:express:middleware medium framework:express:middleware:app.use identifier-arg",
    ])
  })

  it("rates the same shapes medium in a file that does not import express", async () => {
    await workspace.writeSource(
      "src/mystery.ts",
      [
        `const app = someFactory()`,
        `const router = Router()`,
        `app.get('/', h)`,
        `app.use((req, res, next) => next())`,
        `app.use('/api', router)`,
        `app.use('/v1', Router())`,
      ].join("\n"),
    )

    const ir = await scanWorkspace()

    expect(classifiedIn(ir, "src/mystery.ts")).toEqual([
      "app__get__$__d0 framework:express:route medium framework:express:route:app.get",
      "app__use__$api__d0 framework:express:mount medium framework:express:mount:app.use router-identifier",
      "app__use__$v1__d0 framework:express:mount medium framework:express:mount:app.use router-call",
      "app__use__d0 framework:express:middleware medium framework:express:middleware:app.use arity-3",
      "router framework:express:router medium framework:express:router:Router",
    ])
  })

  it("leaves what has no Express shape unclassified", async () => {
    await workspace.writeSource(
      "src/misc.ts",
      [
        `import express from "express"`,
        `const app = express()`,
        `const limit = 42`,
        `console.log("starting")`,
        `app.use((req, res) => res.end())`,
        `app.listen(3000)`,
        `export function formatIso(d: Date) { return d.toISOString() }`,
      ].join("\n"),
    )

    const ir = await scanWorkspace()
    const symbols = ir.symbols.filter((s) => s.source.file === "src/misc.ts")

    expect(symbols.map((s) => s.name)).toEqual(
      expect.arrayContaining(["app", "limit", "formatIso"]),
    )
    expect(classifiedIn(ir, "src/misc.ts")).toEqual([])
  })

  it("classifies only the names bound to a Router call in statements declaring several", async () => {
    await workspace.writeSource(
      "src/routes.ts",
      [
        `import express, { Router } from "express"`,
        `export const router = express.Router(), API_PREFIX = "/api/v1", MAX_BODY = 1024`,
        `export const limit = 10, adminRouter = express.Router()`,
        `export const usersRouter = Router(), auditRouter = express.Router()`,
      ].join("\n"),
    )

    const ir = await scanWorkspace()

    expect(
      ir.symbols
        .filter((s) => s.extKind === "framework:express:router")
        .map((s) => s.name)
        .sort(),
    ).toEqual(["adminRouter", "auditRouter", "router", "usersRouter"])
  })
})

describe("scan — an app beside a string joined from as many lines as generated code writes", () => {
  it("classifies the route", GENERATED_SOURCE_TEST, async () => {
    const schema = generatedRun(" + ", (i) => `"line ${i}\\n"`)
    const app = inExpressApp(`const SCHEMA = ${schema}\napp.get("/schema", show)`)

    expect(await callIn(app, GENERATED_SOURCE_CONFIG)).not.toBeNull()
  })
})

describe("scan — a route method name is not a route", () => {
  it.each([
    ["Express's settings getter", `app.get("env")`],
    ["a cache delete", `cache.delete("stale-key")`],
    ["a settings read", `settings.get("port")`],
    ["a Map delete", `seen.delete(process.argv[2])`],
    ["a URLSearchParams delete", `url.searchParams.delete("sslmode")`],
    ["an HTTP client posting data", `axios.post(url, { id: 1 })`],
    ["a call with no arguments", `client.get()`],
    ["an HTTP client passing options", `client.get(url, { headers: { accept: "json" } })`],
    ["a delete handed a list of keys", `cache.delete("users", ["a", "b"])`],
    ["a get handed a choice of defaults", `config.get("port", isProd ? 80 : 3000)`],
    ["a put handed a computed value", `cache.put(key, count + 1)`],
    ["a getter whose only other argument is a comment", `app.get("env" /* the mode */)`],
    // Counted as an argument, the comment would stand in the path's place, `key` as the handler.
    ["a delete whose only argument has a comment in front", `seen.delete(/* oldest */ key)`],
    ["a delete at the end of a chain with no route call", `db.collection("users").delete(id)`],
    ["a delete up a route call whose argument is not a path", `db.route("users").delete(recordId)`],
  ])("abstains on %s", async (_label, line) => {
    expect(await callIn(inExpressApp(line))).toBeNull()
  })

  it("abstains on a cache delete in a file with no Express import", async () => {
    // A route there is rated medium, and an unrelated `import express` added later made it high.
    expect(await callIn(`cache.delete("key")`)).toBeNull()
  })

  // Real registrations left unclassified on purpose, each one a documented limit of the plugin.
  it.each([
    ["a handler that is awaited", `app.get("/users", await makeHandler())`],
    ["a handler that is constructed", `app.get("/users", new AsyncHandler(listUsers))`],
    ["a handler behind an old-style assertion", `app.get("/users", <RequestHandler>listUsers)`],
    [
      "an app.route chain bound to a name first",
      `const userRoute = app.route("/users")\nuserRoute.get(listUsers)`,
    ],
    ["an app.route chain whose path is a name", `app.route(USERS_PATH).get(listUsers)`],
  ])("knowingly abstains on %s", async (_label, line) => {
    expect(await callIn(inExpressApp(line))).toBeNull()
  })

  it.each([
    ["an inline handler", `app.get("/users", (req, res) => res.json([]))`, "app.get"],
    ["a handler identifier", `app.get("/users", listUsers)`, "app.get"],
    ["a controller method", `app.get("/users", users.list)`, "app.get"],
    [
      "a wrapped inline handler",
      `app.get("/users", asyncHandler(async (req, res) => res.json([])))`,
      "app.get",
    ],
    [
      "middleware before the handler",
      `app.post("/users", validate(schema), createUser)`,
      "app.post",
    ],
    [
      "its path up an app.route chain",
      `app.route("/users").get((req, res) => res.json([]))`,
      "app.get",
    ],
    ["a handler identifier up an app.route chain", `app.route("/users").get(listUsers)`, "app.get"],
    [
      "an app.route chain with a non-null assertion",
      `app.route("/users")!.get(listUsers)`,
      "app.get",
    ],
    ["an app.route path in backticks", "app.route(`/users`).get(listUsers)", "app.get"],
    ["an array of handlers", `app.get("/users", [authenticate, listUsers])`, "app.get"],
    ["a spread of handlers", `app.get("/users", ...handlers)`, "app.get"],
    ["a spread carrying the path as well", `app.get(...routeArgs)`, "app.get"],
    ["a wrapped handler identifier", `app.get("/users", asyncHandler(listUsers))`, "app.get"],
    ["a bound controller method", `app.get("/users", users.list.bind(users))`, "app.get"],
    ["a handler cast to its type", `app.get("/users", listUsers as RequestHandler)`, "app.get"],
    ["a handler picked by key", `app.get("/users", handlers["list"])`, "app.get"],
    [
      "a handler picked by a condition",
      `app.get("/users", isProd ? cachedList : liveList)`,
      "app.get",
    ],
    ["a handler with a || fallback", `app.get("/users", custom || defaultHandler)`, "app.get"],
    ["a handler with a ?? fallback", `app.get("/users", options.handler ?? fallback)`, "app.get"],
    [
      "a handler factory handed only options",
      `app.get("/auth/google", passport.authenticate("google", { scope: ["profile"] }))`,
      "app.get",
    ],
    [
      "a preflight a middleware factory answers",
      `app.options("/users/:id", cors())`,
      "app.options",
    ],
    ["a HEAD handler", `app.head("/health", (req, res) => res.end())`, "app.head"],
  ])("classifies a route with %s", async (_label, line, receiverAndMethod) => {
    expect(await callIn(inExpressApp(line))).toBe(
      `framework:express:route high framework:express:route:${receiverAndMethod}`,
    )
  })
})

describe("scan — a .use argument behind a wrapper", () => {
  it.each([
    [
      "a handler identifier cast to its type",
      `app.use(logger as RequestHandler)`,
      "framework:express:middleware medium framework:express:middleware:app.use identifier-arg",
    ],
    [
      "an inline handler cast to its type",
      `app.use(((req, res, next) => next()) as RequestHandler)`,
      "framework:express:middleware high framework:express:middleware:app.use arity-3",
    ],
    [
      "a router cast to its type",
      `const apiRouter = express.Router()\napp.use("/api", apiRouter as Router)`,
      "framework:express:mount high framework:express:mount:app.use router-identifier",
    ],
  ])("classifies %s as the bare argument is", async (_label, line, expected) => {
    expect(await callIn(inExpressApp(line))).toBe(expected)
  })

  it("does not read an old-style assertion, as the language plugin does not", async () => {
    expect(await callIn(inExpressApp(`app.use(<RequestHandler>logger)`))).toBeNull()
  })
})

describe("scan — a call's derivedBy", () => {
  it.each([
    [
      "a route chain wrapped over several lines",
      `app\n  .route("/users/:id")\n  .get(getUser)\n  .delete(deleteUser)`,
      `app.route("/users/:id").get(getUser).delete(deleteUser)`,
      "framework:express:route high framework:express:route:app.delete framework:express:route:app.get",
    ],
    [
      "a route with a line comment in its chain",
      `app // users\n  .get("/users", listUsers)`,
      `app.get("/users", listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
    [
      "a route whose dot ends a line",
      `app.\n  get("/users", listUsers)`,
      `app.get("/users", listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
    [
      "a route on a receiver cast to its type",
      `;(app as Express).get("/users", listUsers)`,
      `app.get("/users", listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
    [
      "a route on a receiver that satisfies its type",
      `;(app satisfies Express).get("/users", listUsers)`,
      `app.get("/users", listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
    [
      "a route on a receiver with a non-null assertion",
      `app!.get("/users", listUsers)`,
      `app.get("/users", listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
    [
      "error middleware after a comment holding a ;",
      `app // admin; see the runbook\n  .use((err, req, res, next) => res.end())`,
      `app.use((err, req, res, next) => res.end())`,
      "framework:express:error-middleware high framework:express:error-middleware:app.use arity-4",
    ],
    [
      "a mount wrapped over two lines",
      `const adminRouter = express.Router()\napp\n  .use("/api", adminRouter)`,
      `const adminRouter = express.Router()\napp.use("/api", adminRouter)`,
      "framework:express:mount high framework:express:mount:app.use router-identifier",
    ],
    [
      "middleware after a block comment",
      `app /* logs */ .use((req, res, next) => next())`,
      `app.use((req, res, next) => next())`,
      "framework:express:middleware high framework:express:middleware:app.use arity-3",
    ],
  ])("names %s as its one-line spelling does", async (_label, written, oneLine, expected) => {
    expect(await namedCallIn(inExpressApp(written))).toBe(expected)
    expect(await namedCallIn(inExpressApp(oneLine))).toBe(expected)
  })

  it.each([
    [
      "a mount chained after middleware",
      `const adminRouter = express.Router()\napp.use(cors()).use("/api", adminRouter)`,
      "framework:express:mount high framework:express:mount:app.use router-identifier",
    ],
    [
      "error middleware chained after a path's middleware",
      `app.use('/a; b', audit).use((err, req, res, next) => res.end())`,
      "framework:express:error-middleware high framework:express:error-middleware:app.use arity-4",
    ],
    [
      "a route on a Router made in the statement",
      `express.Router().get("/users", listUsers)`,
      "framework:express:route high framework:express:route:express.get",
    ],
    [
      "a route chained past a call on a receiver cast to its type",
      `;(app as Express).route("/users").get(listUsers)`,
      "framework:express:route high framework:express:route:app.get",
    ],
  ])("names %s by the name its chain starts from", async (_label, line, expected) => {
    expect(await namedCallIn(inExpressApp(line))).toBe(expected)
  })

  it.each([
    ["two methods", `app.route("/users").get(listUsers).post(createUser)`, ["app.post", "app.get"]],
    [
      "a method behind an all",
      `app.route("/users").all(requireUser).get(listUsers)`,
      ["app.get", "app.all"],
    ],
    [
      "a method registered twice",
      `app.route("/users").get(audit).get(listUsers).put(updateUser)`,
      ["app.put", "app.get"],
    ],
    [
      "routes at their own paths",
      `app.get("/a", requireUser, listA).post("/b", createB)`,
      ["app.post", "app.get"],
    ],
    [
      "a method behind a preflight",
      `app.route("/users/:id").get(requireAdmin, getUser).options(cors())`,
      ["app.options", "app.get"],
    ],
  ])(
    "names every method a chain of %s registers, the one the Symbol is named after first",
    async (_label, line, methods) => {
      expect(await namedCallIn(inExpressApp(line))).toBe(
        [
          "framework:express:route high",
          ...methods.map((m) => `framework:express:route:${m}`),
        ].join(" "),
      )
    },
  )

  it.each([
    [
      "a factory wrapped onto a second line after a comment",
      "express /* v5 */\n  .Router()",
      "express.Router",
    ],
    ["a factory on a receiver cast to its type", "(express as any).Router()", "express.Router"],
    ["a factory reached through require", `require("express").Router()`, "require.Router"],
  ])("names a Router made by %s", async (_label, initializer, callee) => {
    expect(await routerIn(initializer)).toEqual([
      `router framework:express:router high framework:express:router:${callee}`,
    ])
  })

  it("classifies a Router a default export makes", async () => {
    await workspace.writeSource(
      "src/app.ts",
      [`import express from "express"`, "export default express.Router()"].join("\n"),
    )

    expect(classifiedIn(await scanWorkspace(), "src/app.ts")).toEqual([
      "<default> framework:express:router high framework:express:router:express.Router",
    ])
  })
})

describe("scan — the middleware a registration hands its handler to", () => {
  it.each([
    [
      "a route's middleware before an inline handler",
      `app.get("/users", requireAdmin, async (req, res) => res.json([]))`,
      ["requireAdmin"],
    ],
    [
      "a route's middleware before a named handler",
      `app.get("/users", requireAdmin, validate(userQuery), listUsers)`,
      ["requireAdmin", "validate(userQuery)"],
    ],
    [
      "a factory's arguments, an object's members included",
      `app.delete("/users", requireRole("admin"), rateLimit({ max: 10 }), deleteUsers)`,
      [`requireRole("admin")`, "rateLimit({ max: 10 })"],
    ],
    [
      "middleware handed in an array, as Express flattens it",
      `app.post("/users", [auth.required, [audit]], createUser)`,
      ["auth.required", "audit"],
    ],
    [
      "a spread whose contents the statement does not show",
      `app.get("/users", ...guards, listUsers)`,
      ["...guards"],
    ],
    [
      "a spread of an array it does show",
      `app.get("/users", ...[requireAdmin, audit], listUsers)`,
      ["requireAdmin", "audit"],
    ],
    [
      "a property read through brackets",
      `app.get("/users", handlers["auth"], handlers[kind], handlers.list)`,
      ["handlers.auth", "handlers.<computed>"],
    ],
    [
      "a choice between two, and an argument put together at run time",
      `app.get("/users", isProd ? cached : live, requireRole(\`\${role}\`), listUsers)`,
      ["isProd ? cached : live", `requireRole(\`\${role}\`)`],
    ],
    [
      "middleware behind a type assertion",
      `app.get("/users", (requireAdmin as RequestHandler), listUsers)`,
      ["requireAdmin"],
    ],
    [
      "each method of a chain with the method it guards, in the order it registers them",
      `app.route("/users").get(requireUser, listUsers).post(requireAdmin, validate(user), createUser)`,
      ["get:requireUser", "post:requireAdmin", "post:validate(user)"],
    ],
    [
      "a mark for a method of a chain that takes no middleware",
      `app.route("/users/:id").get(getUser).put(requireAdmin, updateUser).delete(deleteUser)`,
      ["get:", "put:requireAdmin", "delete:"],
    ],
    [
      "a mark for the only method of a chain, which takes no middleware",
      `app.route("/users").get(listUsers)`,
      ["get:"],
    ],
    [
      "a mark for a chain whose all takes its handler alone",
      `app.route("/users").all(listUsers)`,
      ["all:"],
    ],
    [
      "a mark for a preflight ending a chain, which takes its handler alone",
      `app.route("/users/:id").get(requireAdmin, getUser).options(cors())`,
      ["get:requireAdmin", "options:"],
    ],
    [
      "each route a statement registers at its own path, with the method it guards",
      `app.get("/a", requireUser, listA).post("/b", createB)`,
      ["get:requireUser", "post:"],
    ],
    [
      "a route of a chain behind a type assertion",
      `;(app.route("/users") as IRoute).get(requireUser, listUsers)`,
      ["get:requireUser"],
    ],
    [
      "what all takes ahead of a method in a chain behind parentheses",
      `;(app.route("/users").all(requireUser)).get(listUsers)`,
      ["all:requireUser", "get:"],
    ],
    [
      "what all takes ahead of a method in a chain, its last handler included",
      `app.route("/users").all(requireUser, audit).get(listUsers).post(createUser)`,
      ["all:requireUser", "all:audit", "get:", "post:"],
    ],
    [
      "what an all that ends its chain takes ahead of its handler",
      `app.route("/users").get(listUsers).all(audit, notAllowed)`,
      ["get:", "all:audit"],
    ],
    ["every argument of use", `app.use(logger, audit)`, ["logger", "audit"]],
    [
      "what use hands a path, the router it mounts included",
      `app.use("/admin", requireAdmin, adminRouter)`,
      ["requireAdmin", "adminRouter"],
    ],
    [
      "what use hands a list of paths",
      `app.use(["/admin", "/staff"], requireAdmin, adminRouter)`,
      ["requireAdmin", "adminRouter"],
    ],
    ["what use hands a regex path", `app.use(/^\\/admin/, requireAdmin)`, ["requireAdmin"]],
    ["what use hands a templated path", `app.use(\`/v\${version}\`, apiRouter)`, ["apiRouter"]],
    ["what use hands an empty list of paths", `app.use([], audit)`, ["audit"]],
    [
      "what use hands a path a const of the module holds",
      `const ADMIN = "/admin"\napp.use(ADMIN, requireAdmin, adminRouter)`,
      ["requireAdmin", "adminRouter"],
    ],
    [
      "what use hands after a name an import binds, which may be middleware",
      `app.use(ADMIN_PATH, requireAdmin, adminRouter)`,
      ["ADMIN_PATH", "requireAdmin", "adminRouter"],
    ],
    ["what use hands in a list of its own", `app.use([audit], apiRouter)`, ["audit", "apiRouter"]],
    ["each use of a chain", `app.use(cors()).use("/api", apiRouter)`, ["cors()", "apiRouter"]],
  ])("records %s", async (_label, line, middleware) => {
    expect((await oneCallIn(inExpressApp(line))).middleware).toEqual(middleware)
  })

  it.each([
    ["a route with a handler alone", `app.get("/users", listUsers)`],
    [
      "a route whose middleware is an inline function",
      `app.get("/users", (req, res, next) => next(), listUsers)`,
    ],
    ["error middleware written inline", `app.use((err, req, res, next) => res.end())`],
  ])("leaves the field out for %s", async (_label, line) => {
    expect(await oneCallIn(inExpressApp(line))).not.toHaveProperty("middleware")
  })

  it.each([
    ["a factory argument in single quotes", `requireRole('admin')`, `requireRole("admin")`],
    ["a factory argument in double quotes", `requireRole("admin")`, `requireRole("admin")`],
    ["a factory argument in a template", "requireRole(`admin`)", `requireRole("admin")`],
    [
      "a factory argument spelled with an escape",
      `requireRole("\\x61dmin")`,
      `requireRole("admin")`,
    ],
    ["a key in single quotes", `handlers['auth']`, "handlers.auth"],
    ["a key in a template", "handlers[`auth`]", "handlers.auth"],
  ])("names %s by its value, not its quotes", async (_label, written, name) => {
    const call = await oneCallIn(inExpressApp(`app.get("/users", ${written}, listUsers)`))
    expect(call.middleware).toEqual([name])
  })

  it("names middleware the same however the registration is wrapped and commented", async () => {
    const wrapped = await oneCallIn(
      inExpressApp(
        [
          "app.get(",
          `  "/users",`,
          "  requireRole( /* the role */ 'admin' ), // gate",
          "  auth",
          "    .required,",
          "  listUsers,",
          ")",
        ].join("\n"),
      ),
    )

    expect(wrapped.middleware).toEqual([`requireRole("admin")`, "auth.required"])
  })
})

describe("scan — the handlers a registration names, as calls", () => {
  it.each([
    [
      "member paths, a bracketed key read as a dotted one",
      `app.get("/users", auth.required, handlers["list"])`,
      ["app.get", "auth.required", "handlers.list"],
    ],
    [
      "handlers in arrays and spreads of arrays, flattened as Express flattens them",
      `app.post("/users", [auth, [audit]], ...[validate], createUser)`,
      ["app.post", "auth", "audit", "validate", "createUser"],
    ],
    [
      "no inline function, whose body is the registration's own",
      `app.get("/users", requireAdmin, (req, res) => res.json([]))`,
      ["res.json", "requireAdmin"],
    ],
    [
      "no factory, which the registration already calls",
      `app.get("/users", requireRole("admin"), listUsers)`,
      ["app.get", "requireRole", "listUsers"],
    ],
    [
      "no handler a factory is handed, only the factory",
      `app.get("/users", asyncHandler(listUsers))`,
      ["app.get", "asyncHandler"],
    ],
    [
      "a path a name holds as though it were middleware",
      `app.use(API_PREFIX, apiRouter)`,
      ["app.use", "API_PREFIX", "apiRouter"],
    ],
    [
      "nothing a name does not spell",
      `app.get("/users", ...guards, handlers[kind], isProd ? cached : live)`,
      ["app.get"],
    ],
    ["what use hands over", `app.use(logger, audit)`, ["app.use", "logger", "audit"]],
    [
      "what a mount hands over, the router included",
      `app.use("/admin", requireAdmin, adminRouter)`,
      ["app.use", "requireAdmin", "adminRouter"],
    ],
    [
      "each method of a chain's handlers, in the order it registers them",
      `app.route("/users").get(listUsers).post(requireAdmin, createUser)`,
      [
        "app.route.get.post",
        "app.route.get",
        "app.route",
        "listUsers",
        "requireAdmin",
        "createUser",
      ],
    ],
  ])("calls %s", async (_label, line, targets) => {
    expect((await oneCallIn(inExpressApp(line))).calls.map((call) => call.target)).toEqual(targets)
  })

  it("links a handler and a middleware to the declarations they name", async () => {
    await workspace.writeSource(
      "src/users.ts",
      "export function listUsers(req, res) { res.json([]) }\n",
    )
    await workspace.writeSource(
      "src/guards.ts",
      "export function requireAdmin(req, res, next) { next() }\n",
    )
    const route = await oneCallIn(
      [
        `import express from "express"`,
        `import { requireAdmin } from "./guards"`,
        `import { listUsers } from "./users"`,
        `const app = express()`,
        `app.get("/users", requireAdmin, listUsers)`,
      ].join("\n"),
    )

    expect(route.calls.map((call) => [call.target, call.resolved])).toEqual([
      ["app.get", null],
      ["requireAdmin", "ts:src/guards.ts#requireAdmin"],
      ["listUsers", "ts:src/users.ts#listUsers"],
    ])
  })
})

describe("scan — what a use hands over", () => {
  const mount = (confidence: string, tag: string) =>
    `framework:express:mount ${confidence} framework:express:mount:app.use ${tag}`
  const middleware = (tag: string) =>
    `framework:express:middleware medium framework:express:middleware:app.use ${tag}`

  it.each([
    ["a middleware factory's call", `app.use(helmet())`, middleware("factory-call")],
    [
      "a Router the module declares",
      `const api = express.Router()\napp.use("/api", api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router the module exports",
      `export const api = express.Router()\napp.use("/api", api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router declared under an assertion",
      `const api = express.Router() as Router\napp.use("/api", api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router declared with var",
      `var api = express.Router()\napp.use("/api", api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a name the module imports",
      `import { requireAdmin } from "./guards"\napp.use("/admin", requireAdmin)`,
      mount("medium", "router-identifier"),
    ],
    [
      "a name bound to another factory's result",
      `const api = createApiRouter()\napp.use("/api", api)`,
      mount("medium", "router-identifier"),
    ],
    [
      "a function the module declares",
      `function audit(req, res, next) { next() }\napp.use("/audit", audit)`,
      middleware("identifier-arg"),
    ],
    [
      "a function the module exports",
      `export function audit(req, res, next) { next() }\napp.use("/audit", audit)`,
      middleware("identifier-arg"),
    ],
    [
      "an arrow the module binds",
      `const audit = (req, res, next) => next()\napp.use("/audit", audit)`,
      middleware("identifier-arg"),
    ],
    [
      "a function expression the module binds",
      `const audit = function (req, res, next) { next() }\napp.use("/audit", audit)`,
      middleware("identifier-arg"),
    ],
    ["a Router factory's call", `app.use("/api", express.Router())`, mount("high", "router-call")],
    [
      "a module it requires",
      `app.use("/users", require("./routes/users"))`,
      mount("medium", "require-call"),
    ],
    [
      "a member of a module it requires",
      `app.use("/users", require("./routes").users)`,
      mount("medium", "require-call"),
    ],
    [
      "a static file server",
      `app.use("/static", express.static("public"))`,
      middleware("factory-call"),
    ],
    [
      "a middleware factory's call after a path",
      `app.use("/api", rateLimit({ max: 10 }))`,
      middleware("factory-call"),
    ],
    [
      "a Router at a path a const holds",
      `const PREFIX = "/api"\nconst api = express.Router()\napp.use(PREFIX, api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router at an array of paths",
      `const api = express.Router()\napp.use(["/v1", "/v2"], api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router at a template's path",
      `const v = 1\nconst api = express.Router()\napp.use(\`/\${v}\`, api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router with no path",
      `const api = express.Router()\napp.use(api)`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router at a path an import holds",
      `import { PREFIX } from "./config"\nconst api = express.Router()\napp.use(PREFIX, api)`,
      mount("high", "router-identifier"),
    ],
    [
      "middleware ahead of a Router",
      `const admin = express.Router()\napp.use("/admin", (req, res, next) => next(), admin)`,
      mount("high", "router-identifier"),
    ],
    [
      "middleware ahead of a name the module imports",
      `import { admin } from "./admin"\napp.use("/admin", requireAuth, admin)`,
      mount("medium", "router-identifier"),
    ],
    [
      "an array of middleware and a Router",
      `const admin = express.Router()\napp.use("/admin", [requireAuth, admin])`,
      mount("high", "router-identifier"),
    ],
    [
      "a Router ahead of a fallback",
      `const api = express.Router()\napp.use("/api", api, (req, res) => res.end())`,
      mount("high", "router-identifier"),
    ],
    [
      "middleware ahead of a module it requires",
      `app.use("/admin", requireAuth, require("./admin"))`,
      mount("medium", "require-call"),
    ],
    [
      "a Router ahead of an error handler",
      `const api = express.Router()\napp.use("/api", api, (err, req, res, next) => next(err))`,
      "framework:express:error-middleware high framework:express:error-middleware:app.use arity-4",
    ],
    [
      "middleware ahead of a function the module declares",
      `function audit(req, res, next) { next() }\napp.use("/audit", requireAuth, audit)`,
      middleware("identifier-arg"),
    ],
    [
      "two names an import may hold, with no path",
      `import { a, b } from "./guards"\napp.use(a, b)`,
      middleware("identifier-arg"),
    ],
  ])("classifies a use handed %s", async (_label, lines, expected) => {
    expect(await callIn(inExpressApp(lines))).toBe(expected)
  })
})

describe("scan — a use handed names in an array", () => {
  it.each([
    [
      "a library's own plugins, in a file that imports no express",
      `import * as echarts from "echarts/core"\necharts.use([BarChart, CanvasRenderer])`,
      [],
    ],
    [
      "handlers, on a Router the module binds",
      `import { Router } from "./web"\nconst api = Router()\napi.use([requireAuth, audit])`,
      ["framework:express:middleware"],
    ],
    [
      "handlers, in a file that imports express",
      `import type { Express } from "express"\nimport { app } from "./app"\napp.use([requireAuth, audit])`,
      ["framework:express:middleware"],
    ],
  ])("classifies %s", async (_label, source, kinds) => {
    await workspace.writeSource("src/setup.ts", source)

    const { symbols } = await scanWorkspace()
    const uses = symbols.filter(({ kind, name }) => kind === "call" && name.includes("__use__"))
    expect(uses.flatMap(({ extKind }) => extKind ?? [])).toEqual(kinds)
  })
})

describe("scan — a registration written with type arguments behind an `await` or a `void`", () => {
  const read = async (statement: string) => {
    const call = await oneCallIn(inExpressApp(statement))
    return {
      classification: classification(call),
      middleware: call.middleware ?? [],
      routes: call.routes ?? [],
    }
  }

  it.each([
    ["a `void` route", 'void app.get<P>("/users", auth, h)'],
    ["an awaited route", 'await app.get<P>("/users", auth, h)'],
    ["a route chained on a `void` path", 'void app.route<P>("/users").get(auth, h)'],
    ["an awaited route typed after its path", 'await app.route("/users").get<P>(auth, h)'],
    ["a `void` use", "void app.use<P>(auth)"],
  ])("reads %s as it reads it without them", async (_label, statement) => {
    const typed = await read(statement)
    expect(typed).toEqual(await read(statement.replaceAll(/<\w+>/g, "")))
  })
})
