import { declaratorValue, middlewareNames, type SyntaxNode, wrapperNames } from "@aburi/core"
import { describe, expect, it } from "vitest"
import { parseSource, requireTree } from "./fixtures/ctx"

async function written(expression: string): Promise<SyntaxNode> {
  const { tree } = await parseSource(`const value = ${expression}`, "src/a.ts")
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

  it("spells an operation nested as deep as generated source nests one", async () => {
    const [name] = await nameOf(`limit(${Array.from({ length: 5000 }, () => "a").join(" + ")})`)

    expect(name).toHaveLength("limit()".length + 5000 + 4999 * 3)
  })
})

describe("wrapperNames, of the calls a function goes through", () => {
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
    expect(wrapperNames(await written(expression))).toEqual(names)
  })
})
