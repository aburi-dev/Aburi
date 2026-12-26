import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { fetchEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("got-and-ky")

/** Each request a Symbol sends: its method and URL, then what its options name. */
async function requestsOf(files: Record<string, readonly string[]>, id: string): Promise<string[]> {
  const lineup = { languages: [langTypescriptPlugin], effects: [fetchEffectsPlugin] }
  const { effects } = await readEffects(workspace, lineup, files, id)
  return effects.map((effect) => {
    const [, , request, , ...clauses] = effectLine(effect).split(" ")
    return [request, ...clauses].join(" ")
  })
}

const requestsIn = (header: readonly string[], ...body: readonly string[]): Promise<string[]> =>
  requestsOf(
    {
      "src/a.ts": [...header, "export async function run(id: string, options: O) {", ...body, "}"],
    },
    "ts:src/a.ts#run",
  )

describe("scan — got", () => {
  const GOT = ['import got from "got"']

  it.each<[string, string, string]>([
    ["a URL alone", 'await got("https://a.com/x").json()', "GET:https://a.com/x"],
    [
      "a method's name, with what the options ask for",
      'await got.post("https://a.com/x", { json: {}, headers: { "X-A": id }, searchParams: { q: id } })',
      "POST:https://a.com/x headers.x-a searchParams.q",
    ],
    [
      "a method the options state",
      `await got(\`https://a.com/\${id}\`, { method: "delete" })`,
      "DELETE:https://a.com/*",
    ],
    [
      "options alone",
      'await got({ url: "https://a.com/x", method: "PUT" })',
      "PUT:https://a.com/x",
    ],
    ["what may be the options", "await got(options)", "*:*"],
    ["a URL the source does not spell", "await got(id, { json: {} })", "GET:*"],
    ["a stream", 'got.stream.put("https://a.com/x")', "PUT:https://a.com/x"],
    ["pages", 'await got.paginate.all("https://a.com/x")', "GET:https://a.com/x"],
    [
      "a prefix of the request's own",
      'await got("x", { prefixUrl: "https://a.com/v1" })',
      "GET:https://a.com/v1/x",
    ],
  ])("reads a request by %s", async (_label, statement, request) => {
    expect(await requestsIn(GOT, statement)).toEqual([request])
  })

  it("reads one through an instance, which adds to the one it extends", async () => {
    const header = [
      ...GOT,
      'const api = got.extend({ prefixUrl: "https://a.com/v1" })',
      'const saving = api.extend({ method: "PUT" })',
      'const moved = api.extend({ retry: 1 }, { prefixUrl: "https://b.com" })',
      "const other = api.extend(settings)",
    ]
    expect(
      await requestsIn(
        header,
        'await api.get("users")',
        'await saving("users")',
        'await moved.get("users")',
        'await other.get("users")',
      ),
    ).toEqual([
      "GET:https://a.com/v1/users",
      "PUT:https://a.com/v1/users",
      "GET:https://b.com/users",
      "GET:*/users",
    ])
  })

  it("follows an instance to the module that exports it, and to its type", async () => {
    const files = {
      "src/api.ts": [
        ...GOT,
        'export const api = got.extend({ prefixUrl: "https://a.com" })',
        "export const users = api.extend({ timeout: 1 })",
      ],
      "src/a.ts": [
        'import type { Got } from "got"',
        'import { api, users } from "./api"',
        "const retrying = api.extend({ retry: 1 })",
        "export class Users {",
        "  constructor(private readonly http: Got) {}",
        "  async all() {",
        '    await api.get("a")',
        '    await retrying.get("b")',
        '    await users.get("c")',
        '    await this.http.get("d")',
        "  }",
        "}",
      ],
    }
    expect(await requestsOf(files, "ts:src/a.ts#Users.all")).toEqual([
      "GET:https://a.com/a",
      "GET:https://a.com/b",
      "GET:*/c",
      "GET:*/d",
    ])
  })

  it("reads what `require` binds", async () => {
    const files = {
      "src/a.js": [
        'const got = require("got")',
        "exports.run = async () => {",
        '  await got("https://a.com")',
        '  await got.head("https://a.com")',
        "}",
      ],
    }
    expect(await requestsOf(files, "ts:src/a.js#exports.run")).toEqual([
      "GET:https://a.com",
      "HEAD:https://a.com",
    ])
  })
})

describe("scan — ky", () => {
  const KY = ['import ky, { type KyInstance } from "ky"']

  it.each<[string, readonly string[], string, string]>([
    ["a URL alone", [], 'await ky("https://a.com/x").json()', "GET:https://a.com/x"],
    ["what may be a `Request`", [], "await ky(id, { retry: 1 })", "*:*"],
    ["a method's name", [], 'await ky.patch("https://a.com/x")', "PATCH:https://a.com/x"],
    [
      "the prefix of an instance",
      ['const api = ky.create({ prefixUrl: "https://a.com/v1" })'],
      'await api.get("users")',
      "GET:https://a.com/v1/users",
    ],
    [
      "the prefix, which a leading slash does not leave",
      ['const api = ky.create({ prefix: "/api" })'],
      'await api.get("/users")',
      "GET:/api/users",
    ],
    [
      "the base, which a leading slash does",
      ['const api = ky.create({ baseUrl: "https://a.com/v1/" })'],
      'await api.get("/users")',
      "GET:https://a.com/users",
    ],
    [
      "the directory of the base",
      ['const api = ky.create({ baseUrl: "https://a.com/v1/index" })'],
      'await api.get("./users")',
      "GET:https://a.com/v1/users",
    ],
    [
      "the prefix under the base",
      [
        'const site = ky.create({ baseUrl: "https://a.com/v1/" })',
        'const api = site.extend({ prefix: "users" })',
      ],
      "await api.delete(id)",
      "DELETE:*",
    ],
    [
      "an instance that starts over",
      [
        'const site = ky.create({ prefix: "https://a.com" })',
        "const api = site.create({ retry: 1 })",
      ],
      'await api.get("https://b.com")',
      "GET:https://b.com",
    ],
  ])("reads a request by %s", async (_label, header, statement, request) => {
    expect(await requestsIn([...KY, ...header], statement)).toEqual([request])
  })

  it("leaves what is not the client's alone", async () => {
    expect(
      await requestsIn(
        [...KY, "const api = ky.create({})"],
        'await api.extend({}).retry("a")',
        'await input.ky.get("a")',
        "ky.stop.toString()",
      ),
    ).toEqual([])
  })
})
