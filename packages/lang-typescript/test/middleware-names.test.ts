import {
  declaratorValue,
  middlewareNames,
  type SyntaxNode,
  wrappingOf,
  wrappingOfDeclared,
} from "@aburi/core"
import { describe, expect, it } from "vitest"
import { parseSource, requireTree } from "./fixtures/ctx"

async function written(expression: string, module = ""): Promise<SyntaxNode> {
  const { tree } = await parseSource(`const value = ${expression}\n${module}`, "src/a.ts")
  const statement = requireTree(tree).rootNode.namedChildren[0]
  const value = statement == null ? null : declaratorValue(statement, "value")
  if (value === null) throw new Error(`test fixture invariant: no value in ${expression}`)
  return value
}

const nameOf = async (expression: string) => middlewareNames([await written(expression)])

describe("middlewareNames, of what a framework is handed", () => {
  it.each([
    ["an object's members", 'cors({ origin: "*" })', 'cors({ origin: "*" })'],
    [
      "members in the order of their keys, a quoted key as the name it is",
      "limit({ 'windowMs': 1, max: 5, \"retry-after\": 2 })",
      'limit({ max: 5, "retry-after": 2, windowMs: 1 })',
    ],
    ["an empty object", "cors({})", "cors({})"],
    ["a property written as its name alone", "limit({ max })", "limit({ max })"],
    [
      "objects and arrays inside one",
      "helmet({ csp: { directives: { defaultSrc: [\"'self'\", cdn] } } })",
      "helmet({ csp: { directives: { defaultSrc: [\"'self'\", cdn] } } })",
    ],
    [
      "a spread where it is written, since what follows overrides it",
      "limit({ max: 5, by: ip, ...defaults, window: 1, burst: 2 })",
      "limit({ by: ip, max: 5, ...defaults, burst: 2, window: 1 })",
    ],
    [
      "a computed key where it is written",
      "limit({ max: 5, [key]: 1, by: ip })",
      "limit({ max: 5, [key]: 1, by: ip })",
    ],
    [
      "a function among the options, however it is written, as unread",
      "limit({ skip: (req) => req.ok, key(req) { return req.ip }, max: 5 })",
      "limit({ key: …, max: 5, skip: … })",
    ],
    ["a function handed beside them", "limit(() => 5, { max: 5 })", "limit(…, { max: 5 })"],
    ["arithmetic", "limit({ window: 15 * 60 * 1000 })", "limit({ window: 15 * 60 * 1000 })"],
    [
      "an operand in parentheses, needed or not",
      "limit({ a: 1 + 2 * 3, b: (1 + 2) * 3, c: (1 * 2) + 3 })",
      "limit({ a: 1 + (2 * 3), b: (1 + 2) * 3, c: (1 * 2) + 3 })",
    ],
    [
      "a value with a fallback",
      'cors({ origin: process.env.ORIGIN ?? "*" })',
      'cors({ origin: process.env.ORIGIN ?? "*" })',
    ],
    [
      "a choice",
      "limit({ max: isProd && !isTest ? 5 : 500 })",
      "limit({ max: (isProd && !isTest) ? 5 : 500 })",
    ],
    ["a sign and a word operator", "f(-1, typeof x, void 0)", "f(-1, typeof x, void 0)"],
    [
      "a regular expression",
      "cors({ origin: /\\.a\\.com$/i })",
      "cors({ origin: /\\.a\\.com$/i })",
    ],
    [
      "a string put together at run time",
      `cors({ origin: \`https://\${host}/\\\`\${port ?? 80}\` })`,
      `cors({ origin: \`https://\${host}/\\\`\${port ?? 80}\` })`,
    ],
    [
      "what a module's environment holds",
      "cors({ origin: import.meta.env.ORIGIN! })",
      "cors({ origin: import.meta.env.ORIGIN })",
    ],
    [
      "a schema a chain builds",
      'validate("json", z.object({ role: z.enum(["a"]).optional() }))',
      'validate("json", z.object({ role: z.enum(["a"]).optional() }))',
    ],
    [
      "a member of what `new` makes",
      "new Limiter<Req>({ max: 5 }).handle",
      "new Limiter({ max: 5 }).handle",
    ],
    ["a choice between handlers", "isProd ? requireAdmin : noop", "isProd ? requireAdmin : noop"],
    ["a member of a choice", "(custom ?? auth).handle", "(custom ?? auth).handle"],
    ["one it awaits", "await loadGuard()", "await loadGuard()"],
    [
      "one it awaits with a type argument, as it is without",
      "await limiter<Req>({ max: 5 })",
      "await limiter({ max: 5 })",
    ],
    [
      "a member of one it awaits with a type argument",
      "(await limiter<Req>({ max: 5 })).handle",
      "(await limiter({ max: 5 })).handle",
    ],
    [
      "a difference grouped to the right, which another grouping changes",
      "limit({ max: a - (b - c) })",
      "limit({ max: a - (b - c) })",
    ],
    ["a class written in place", "guard(class {})", "guard(…)"],
    ["a call of a function written in place", "(() => auth)()", "<computed>()"],
  ])("spells %s", async (_label, expression, name) => {
    expect(await nameOf(expression)).toEqual([name])
  })

  it("spells one name whatever a formatter does to its source", async () => {
    const compact = 'limit({max:5,origin:["a",`b`],...rest,by:(a*b)+c})'
    const spread = [
      "limit({",
      "  // the documented limit",
      "  origin: ['a', 'b',],",
      "  'max': 5,",
      "  ...rest,",
      "  by: a * b + c,",
      "})",
    ].join("\n")

    expect(await nameOf(spread)).toEqual(await nameOf(compact))
  })

  it.each([
    ["a number", "limit(.5, 0XFF, 1E5, 1.50)", "limit(0.5, 0xff, 1e5, 1.5)"],
    ["an index", "guards[0XF]", "guards[0xf]"],
    ["a regular expression's flags", "cors(/[/]\\/a/ig)", "cors(/[/]\\/a/gi)"],
    ["a run of `&&`", "guard({ on: x && (y && z) })", "guard({ on: x && y && z })"],
    ["a run of `||`", "guard(x || (y || z))", "guard(x || y || z)"],
    ["a run of `??`", "guard(x ?? (y ?? z))", "guard(x ?? y ?? z)"],
  ])("spells %s as its formatted source does", async (_label, before, formatted) => {
    expect(await nameOf(before)).toEqual(await nameOf(formatted))
  })

  it("spells an operation nested as deep as generated source nests one", async () => {
    const [name] = await nameOf(`limit(${Array.from({ length: 5000 }, () => "a").join(" + ")})`)

    expect(name).toHaveLength("limit()".length + 5000 + 4999 * 3)
  })
})

describe("wrappingOf, of the calls a function goes through", () => {
  it.each<[string, string, string[]]>([
    [
      "one, with the options beside the function",
      'withAuth(async (req) => run(req), { role: "admin" })',
      ['withAuth(…, { role: "admin" })'],
    ],
    [
      "one inside another, outermost first",
      'withAuth(withLog(async () => {}, "x"), { role: "admin" })',
      ['withAuth(…, { role: "admin" })', 'withLog(…, "x")'],
    ],
    [
      "one its options are handed to first",
      'withAuth({ role: "admin" })(async () => {})',
      ['withAuth({ role: "admin" })(…)'],
    ],
    [
      "the chain a builder's last call ends",
      "client.use(isAdmin).input(schema).action(async () => {})",
      ["client.use(isAdmin).input(schema).action(…)"],
    ],
    ["one handed the function by name", "withAuth(listUsers)", ["withAuth(listUsers)"]],
    ["one that makes the function", "NextAuth(options)", ["NextAuth(options)"]],
    ["none, for a function", "async () => {}", []],
    ["none, for a name", "listUsers", []],
  ])("names %s", async (_label, expression, names) => {
    expect(wrappingOf(await written(expression)).names).toEqual(names)
  })

  it.each<[string, string, string[]]>([
    ["what a call is handed by name", "withAuth(listUsers, options)", ["listUsers", "options"]],
    [
      "what a call it is handed is",
      "withAuth(withLog(handlers.list, audit), guard)",
      ["handlers.list", "audit", "guard"],
    ],
    ["what a curried call is handed first", 'withAuth(listUsers)("admin")', ["listUsers"]],
    ["a name that is the function", "listUsers", ["listUsers"]],
    ["nothing, for a function written in place", "withAuth(async () => {}, { role })", []],
  ])("calls %s", async (_label, expression, targets) => {
    const { calls } = wrappingOf(await written(expression))

    expect(calls.map(({ target }) => target)).toEqual(targets)
  })

  it("reads a name the module binds as what it holds, through further names", async () => {
    const value = await written(
      "outer",
      'const outer = inner\nconst inner = withAuth(listUsers, "admin")',
    )

    expect(wrappingOf(value)).toEqual({
      names: ['withAuth(listUsers, "admin")'],
      calls: [
        { target: "outer", line: 1 },
        { target: "listUsers", line: 3 },
      ],
    })
  })

  it.each([
    [
      "a member read off what a call makes",
      'createHandlers({ role: "admin" }).GET',
      "",
      ['createHandlers({ role: "admin" }).GET'],
    ],
    [
      "a member of what `new` makes",
      "new Handlers({ GET: () => {} }).GET",
      "",
      ["new Handlers({ GET: … }).GET"],
    ],
    [
      "a name bound in a pattern, and one in the pattern of another",
      "GET",
      "const { handlers: { GET } } = auth\nconst [, auth] = NextAuth(options)",
      ["NextAuth(options).1.handlers.GET"],
    ],
    [
      "a member of an object the module writes",
      "handlers.GET",
      "const handlers = { ...rest, GET: withAuth(async () => {}, 5), POST }",
      ["withAuth(…, 5)"],
    ],
    [
      "none, for a member a later spread may replace",
      "handlers.GET",
      "const handlers = { GET: withAuth(async () => {}), ...rest }",
      [],
    ],
  ])("names %s", async (_label, expression, module, names) => {
    expect(wrappingOf(await written(expression, module)).names).toEqual(names)
  })

  it.each([
    ["on its own", "handler = withAuth(listUsers)", "handler", "withAuth(listUsers)"],
    ["under its key", "{ GET, POST } = handlers(options)", "GET", "handlers(options).GET"],
    [
      "under another",
      "{ list: GET, ...rest } = handlers(options)",
      "GET",
      "handlers(options).list",
    ],
    [
      "with a default",
      "{ list: GET = none, POST } = handlers(options)",
      "GET",
      "handlers(options).list",
    ],
    ["by position", "[, [GET = none]] = handlers(options)", "GET", "handlers(options).1.0"],
    ["as the rest", "{ GET, ...rest } = handlers(options)", "rest", "handlers(options)"],
    [
      "under a computed key",
      "{ [verb]: GET } = handlers(options)",
      "GET",
      "handlers(options).<computed>",
    ],
  ])("names what a declaration binds a name to, %s", async (_label, declarator, name, expected) => {
    const { tree } = await parseSource(`const ${declarator}`, "src/a.ts")
    const [declaration] = requireTree(tree).rootNode.namedChildren
    if (declaration == null) throw new Error("test fixture invariant: no declaration")

    expect(wrappingOfDeclared(declaration, name).names).toEqual([expected])
  })

  it("calls the member a pattern reads off a name, but not one only a run says", async () => {
    const { tree } = await parseSource(
      "const { users: { GET }, [verb]: POST } = handlers",
      "src/a.ts",
    )
    const [declaration] = requireTree(tree).rootNode.namedChildren
    if (declaration == null) throw new Error("test fixture invariant: no declaration")

    expect(wrappingOfDeclared(declaration, "GET").calls).toEqual([
      { target: "handlers.users.GET", line: 1 },
    ])
    expect(wrappingOfDeclared(declaration, "POST").calls).toEqual([])
  })

  it("reads names that hold each other once", async () => {
    expect(wrappingOf(await written("a", "const a = b\nconst b = a")).names).toEqual([])
  })
})
