import type { CallCandidate } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { BACKSLASH, walkFirstSymbol } from "./fixtures/ctx"

async function callsIn(body: string) {
  return (await walkFirstSymbol(`export async function f(x: any) { ${body} }`)).calls
}

describe("the calls a body makes", () => {
  it.each([
    ["a member chain, as the chain it spells", "prisma.user.create()", ["prisma.user.create"]],
    ["the call nested in a call-only return", "return foo(bar())", ["foo", "bar"]],
    ["a call ahead of the call in its argument", "a(b())", ["a", "b"]],
    ["calls sharing a line, in the order written", "b.log(); a.save()", ["b.log", "a.save"]],
  ])("records %s", async (_label, body, targets) => {
    expect((await callsIn(body)).map((c) => c.target)).toEqual(targets)
  })

  it.each([
    ["an awaited call", "await doThing()", { inAwait: true, inNew: false }],
    ["a construction", "new MyClass()", { inAwait: false, inNew: true }],
    ["a plain call", "doThing()", { inAwait: false, inNew: false }],
  ])("marks %s", async (_label, body, flags) => {
    expect(await callsIn(body)).toMatchObject([flags])
  })
})

describe("a call's arguments", () => {
  it.each([
    ["a literal of each kind", "doThing('users', 42, x)", 3, ["users", "42", null]],
    [
      "a backtick literal, unless it substitutes",
      `doThing(\`users\`, \`a/\${x}\`)`,
      2,
      ["users", null],
    ],
    ["an escape, as the character it names", `db.query("SELECT${BACKSLASH}t1")`, 1, ["SELECT\t1"]],
    ["a line comment after the last one", "doThing(\n  users, // soft delete\n)", 1, [null]],
    ["a comment leading the list", "doThing(/* the table */ 'users', x)", 2, ["users", null]],
    ["a comment between two", "doThing(a, /* and */ b)", 2, [null, null]],
    ["nothing but a comment", "doThing(/* nothing */)", 0, []],
    ["a trailing comma", 'save(x, "draft",)', 2, [null, "draft"]],
    [
      "a literal through the wrappers that keep its value",
      'fetch("/a" as string, (`/b`) as const, ("c")!, 1 satisfies number)',
      4,
      ["/a", "/b", "c", "1"],
    ],
    ["a tagged template, as its tag is handed the text", "sql`select 1`", 1, ["select 1"]],
    [
      "a tagged template with substitutions, as the strings and then each value",
      `sql\`delete from person where id = \${id} and kind = \${"guest"}\``,
      3,
      [null, null, "guest"],
    ],
    [
      "a substitution's value past a comment",
      `sql\`select \${/* the column */ name}\``,
      2,
      [null, null],
    ],
  ])("reads %s", async (_label, body, argumentCount, literalArgs) => {
    expect(await callsIn(body)).toMatchObject([{ argumentCount, literalArgs }])
  })

  it("keeps two literal arguments apart when neither could be read at all", async () => {
    const calls = await callsIn(
      [`db.query("${BACKSLASH}u12b/a")`, `db.query("${BACKSLASH}u12b/b")`].join("\n"),
    )

    expect(calls.map((c) => c.literalArgs)).toEqual([
      [`${BACKSLASH}u12b/a`],
      [`${BACKSLASH}u12b/b`],
    ])
  })
})

describe("a call's template and object arguments", () => {
  it.each([
    [
      "a template's text around each substitution",
      `get(\`/users/\${id}/posts\`, x)`,
      [["/users/", "/posts"], null],
    ],
    ["a substitution at either end", `get(\`\${base}/v1/\${path}\`)`, [["", "/v1/", ""]]],
    [
      "an escape in a template, as the character it names",
      `get(\`a${BACKSLASH}t\${b}\`)`,
      [["a\t", ""]],
    ],
    [
      "a tagged template's strings, ahead of its substitutions",
      `sql\`delete from person where id = \${id}\``,
      [["delete from person where id = ", ""], null],
    ],
  ])("reads %s", async (_label, body, templateArgs) => {
    expect(await callsIn(body)).toMatchObject([{ templateArgs }])
  })

  it.each([
    [
      "each member's string or number, or null for another value",
      'fetch(url, { method: "POST", "cache": `no-store`, port: 3000, 0x1_0: true, body, headers: h, sign() {}, redirect: undefined, priority: null })',
      [
        null,
        {
          method: "POST",
          cache: "no-store",
          port: "3000",
          16: null,
          body: null,
          headers: null,
          sign: null,
          redirect: null,
          priority: null,
        },
      ],
    ],
    [
      "the last member of a name, and no member for a null prototype",
      'fetch(url, { method: "GET", __proto__: null, "__proto__": (null), method: "PUT" })',
      [null, { method: "PUT" }],
    ],
    [
      "nothing for an object whose prototype may hold any member",
      'fetch(url, { method: "GET", __proto__: base })',
      undefined,
    ],
    [
      "a member named __proto__ that sets no prototype",
      "fetch(url, { __proto__, ['__proto__']: x })",
      undefined,
    ],
    [
      "a shorthand member named __proto__",
      "fetch(url, { __proto__ })",
      [null, Object.fromEntries([["__proto__", null]])],
    ],
    ["a wrapped object", 'fetch(url, { method: "POST" } as const)', [null, { method: "POST" }]],
    [
      "nothing for an object a spread can add to",
      "fetch(url, { ...init, method: 'POST' })",
      undefined,
    ],
    ["nothing for an object with a computed key", "fetch(url, { [key]: 'POST' })", undefined],
  ])("reads %s", async (_label, body, objectArgs) => {
    const [call] = await callsIn(body)
    expect(call?.objectArgs).toEqual(objectArgs)
  })

  it("reads a member's template, its text around each substitution, beside the members", async () => {
    const [call] = await callsIn(
      `request(url, { url: \`/orders/\${id}\`, plain: \`/p\`, method: "GET" }, { path: (\`\${a}\`) as string })`,
    )
    expect(call).toMatchObject({
      objectArgs: [null, { url: null, plain: "/p", method: "GET" }, { path: null }],
      objectTemplateArgs: [null, { url: ["/orders/", ""] }, { path: ["", ""] }],
    })
  })

  it("leaves the members' templates out of a call whose objects have none", async () => {
    const [call] = await callsIn(`fetch(\`/a/\${id}\`, { method: "POST", cache: \`no-store\` })`)
    expect(call).not.toHaveProperty("objectTemplateArgs")
  })

  it("leaves every reading out of a call with neither", async () => {
    const [call] = await callsIn("doThing('users', `plain`, x)")
    expect(call).not.toHaveProperty("templateArgs")
    expect(call).not.toHaveProperty("objectArgs")
    expect(call).not.toHaveProperty("objectTemplateArgs")
  })
})

describe("the keys of an object a call is handed", () => {
  const nested = (depth: number): string => (depth === 0 ? "1" : `{ a: ${nested(depth - 1)} }`)

  it.each<[string, string, CallCandidate["outlineArgs"]]>([
    [
      "to every depth, and no value",
      'f(x, { where: { id, "org.slug": "acme", active: true, not: false }, take: 10 })',
      [
        null,
        {
          members: {
            where: { members: { id: null, "org.slug": null, active: true, not: false } },
            take: null,
          },
        },
      ],
    ],
    [
      "by element for an array",
      "f({ OR: [{ a }, b, [{ c }]], data: ([{ d }] as const), id: [1, 2], none: [] })",
      [
        {
          members: {
            OR: [{ members: { a: null } }, null, [{ members: { c: null } }]],
            data: [{ members: { d: null } }],
            id: [null, null],
            none: [],
          },
        },
      ],
    ],
    [
      "with how many members a spread or a computed key adds that it does not spell",
      "f({ ...rest, where: { ...scope, [key]: x, id } })",
      [{ members: { where: { members: { id: null }, open: 2 } }, open: 1 }],
    ],
    [
      "without one that holds `undefined`, and one written twice by its last value",
      "f({ where: undefined, a: { b }, a: c })",
      [{ members: { a: null } }],
    ],
    ["as none for an empty object", "f({ where: {} })", [{ members: { where: { members: {} } } }]],
  ])("reads them %s", async (_label, body, outlineArgs) => {
    const [call] = await callsIn(body)
    expect(call?.outlineArgs).toEqual(outlineArgs)
  })

  it("stops at a depth no query is written to, and says there can be more", async () => {
    const [call] = await callsIn(`f(${nested(40)})`)
    const outline = JSON.stringify(call?.outlineArgs)
    expect(outline.match(/"a"/g)).toHaveLength(16)
    expect(outline).toContain('{"members":{},"open":1}')
  })

  it("leaves them out of a call handed no object literal", async () => {
    const [call] = await callsIn("f(options, [{ a: 1 }])")
    expect(call).not.toHaveProperty("outlineArgs")
  })
})

describe("the text a call's argument is built from", () => {
  it.each<[string, string, CallCandidate["textCallArgs"]]>([
    [
      "a tag and its template, a substitution an argument of its own",
      `db.execute(sql\`delete from person where id = \${id}\`)`,
      [
        {
          target: "sql",
          literalArgs: [null, null],
          templateArgs: [["delete from person where id = ", ""], null],
        },
      ],
    ],
    [
      "a tag with a type argument",
      "db.execute(sql<Row>`select 1`)",
      [{ target: "sql", literalArgs: ["select 1"] }],
    ],
    [
      "a tag with a type argument and a substitution",
      `db.execute(sql<Row>\`select \${id}\` as Query)`,
      [{ target: "sql", literalArgs: [null, null], templateArgs: [["select ", ""], null] }],
    ],
    [
      "a call handed a string",
      'db.execute(x, sql.raw("select 1", options))',
      [null, { target: "sql.raw", literalArgs: ["select 1", null] }],
    ],
    [
      "a wrapped call",
      'db.execute((sql.raw("select 1"))! as Query)',
      [{ target: "sql.raw", literalArgs: ["select 1"] }],
    ],
  ])("is %s", async (_label, body, textCallArgs) => {
    const [call] = await callsIn(body)
    expect(call?.textCallArgs).toEqual(textCallArgs)
  })

  it.each([
    ["a template it is handed as it is", `db.execute(\`select \${id}\`)`],
    ["a call handed no text", "db.execute(statementFor(id))"],
    ["a name", "db.execute(statement)"],
  ])("is left out for %s", async (_label, body) => {
    const [call] = await callsIn(body)
    expect(call).not.toHaveProperty("textCallArgs")
  })
})

describe("a text a `const` holds", () => {
  const heldIn = async (statement: string, argument: string) =>
    (await callsIn(`${statement}; run(null, ${argument})`))[0]?.heldTextArgs

  it.each([
    ["a string", 'const text = "delete from a"', "text", [null, ["delete from a"]]],
    ["a template", `const text = \`delete from \${a} b\``, "text", [null, ["delete from ", " b"]]],
    ["one with an annotation", 'const text: string = "x"', "text as string", [null, ["x"]]],
    ["a `let`", 'let text = "x"', "text", undefined],
    ["what is no text", "const text = make()", "text", undefined],
    ["a text written in place", "", '"x"', undefined],
    ["a parameter", "", "id", undefined],
  ])("is read for %s", async (_label, statement, argument, texts) => {
    expect(await heldIn(statement, argument)).toEqual(texts)
  })
})

describe("an object literal that can hold any member", () => {
  it.each<[string, string, CallCandidate["openObjectArgs"]]>([
    [
      "each member it writes, and which of them come after the spread",
      `fetch(url, { cache: "no-store", ...init, method: "DELETE", port: 3000, path: \`/a/\${id}\`, body })`,
      [
        null,
        {
          members: {
            cache: "no-store",
            method: "DELETE",
            port: "3000",
            path: ["/a/", ""],
            body: null,
          },
          settled: ["method", "port", "path", "body"],
        },
      ],
    ],
    [
      "which of them come after a computed key",
      'fetch(url, { method: "GET", [key]: x, mode: "cors" })',
      [null, { members: { method: "GET", mode: "cors" }, settled: ["mode"] }],
    ],
    [
      "none settled where the spread is last",
      'fetch(url, { method: "GET", ...init })',
      [null, { members: { method: "GET" }, settled: [] }],
    ],
    [
      "a member a spread replaces by the one written over it",
      'fetch(url, { method: "GET", ...init, method: "PUT" })',
      [null, { members: { method: "PUT" }, settled: ["method"] }],
    ],
  ])("says %s", async (_label, body, openObjectArgs) => {
    const [call] = await callsIn(body)
    expect(call?.openObjectArgs).toEqual(openObjectArgs)
  })

  it("is left out where every member is written", async () => {
    const [call] = await callsIn('fetch(url, { method: "GET" })')
    expect(call).not.toHaveProperty("openObjectArgs")
  })
})

describe("the call a call's argument is, by the objects that call is handed", () => {
  it.each<[string, string, CallCandidate["objectCallArgs"]]>([
    [
      "one whose members are all written",
      'send("/a", json({ method: "POST", body }))',
      [
        null,
        {
          target: "json",
          argumentCount: 1,
          literalArgs: [null],
          objectArgs: [{ method: "POST", body: null }],
        },
      ],
    ],
    [
      "one with a spread",
      'send("/a", api.json({ ...opts, method: "POST" }))',
      [
        null,
        {
          target: "api.json",
          argumentCount: 1,
          literalArgs: [null],
          openObjectArgs: [{ members: { method: "POST" }, settled: ["method"] }],
        },
      ],
    ],
  ])("reads %s", async (_label, body, objectCallArgs) => {
    const call = (await callsIn(body)).find((each) => each.target === "send")
    expect(call?.objectCallArgs).toEqual(objectCallArgs)
  })

  it("is left out for a call handed no object", async () => {
    const [call] = await callsIn('send("/a", json(opts))')
    expect(call).not.toHaveProperty("objectCallArgs")
  })
})

describe("the text a function handed to a call gives back", () => {
  it.each([
    ["an arrow's template", `useFetch(() => \`/users/\${id}\`)`, ["/users/", ""]],
    ["an arrow's string", 'useFetch(() => "/users")', ["/users"]],
    ["a body's one return", `useFetch(function () { return \`/users/\${id}\` })`, ["/users/", ""]],
  ])("is %s", async (_label, body, pieces) => {
    const [call] = await callsIn(body)
    expect(call?.returnedTextArgs).toEqual([pieces])
  })

  it.each([
    ["one that does more", 'useFetch(() => { log(); return "/users" })'],
    ["one giving back another value", "useFetch(() => url.value)"],
    ["one with no body to read", "useFetch(() => {})"],
    ["a string", 'useFetch("/users")'],
  ])("is left out for %s", async (_label, body) => {
    const [call] = await callsIn(body)
    expect(call).not.toHaveProperty("returnedTextArgs")
  })
})
