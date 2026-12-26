import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type EffectsRead, effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { supabaseEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("supabase-effects")

interface Read extends Pick<EffectsRead, "declined"> {
  readonly effects: readonly string[]
}

async function read(files: Record<string, readonly string[]>, id: string): Promise<Read> {
  const lineup = { languages: [langTypescriptPlugin], effects: [supabaseEffectsPlugin] }
  const { effects, declined } = await readEffects(workspace, lineup, files, id)
  return { effects: effects.map(effectLine), declined }
}

const CLIENT = [
  'import { createClient } from "@supabase/supabase-js"',
  "const sb = createClient(url, key)",
]

/** What a function with `body` does with a client the file makes. */
const readBody = (...body: readonly string[]): Promise<Read> =>
  read(
    {
      "src/a.ts": [...CLIENT, "export async function run(id: string, rows: Row[]) {", ...body, "}"],
    },
    "ts:src/a.ts#run",
  )

describe("scan — a query of a Supabase table", () => {
  it.each<[string, string, string]>([
    [
      "a read by its columns and its filters",
      'await sb.from("users").select("id, email").eq("team", id).order("name").limit(5)',
      "db.read sb.from.select read:users high eq limit order select.email select.id",
    ],
    [
      "a read of every column",
      'await sb.from("users").select()',
      "db.read sb.from.select read:users high select.*",
    ],
    [
      "a read of tables joined to it, each column under its table",
      'await sb.from("users").select("id, posts(title, author:users!fk(name))", { count: "exact" })',
      "db.read sb.from.select read:users high options.count select.id select.posts.author:users!fk.name select.posts.title",
    ],
    [
      "an insert that reads back what it wrote",
      'await sb.from("users").insert({ name: id }).select().single()',
      "db.write sb.from.insert write:users high select single values.name",
    ],
    [
      "an update",
      'await sb.from("users").update({ name: id }).eq("id", id)',
      "db.write sb.from.update write:users high eq values.name",
    ],
    [
      "an upsert into another schema",
      'await sb.schema("private").from("logs").upsert([{ at: 1 }], { onConflict: "at" })',
      "db.write sb.schema.from.upsert write:logs high options.onConflict values.*",
    ],
    [
      "a delete of every row",
      'await sb.from("users").delete()',
      "db.write sb.from.delete write:users high",
    ],
    [
      "a table the source does not name",
      "await sb.from(id).select(id)",
      "db.read sb.from.select read:* high select.*",
    ],
    [
      "a function of the database's called by GET",
      'await sb.rpc("totals", { team: id }, { get: true })',
      "db.read sb.rpc rpc:totals high",
    ],
  ])("reads %s", async (_label, statement, effect) => {
    expect(await readBody(statement)).toEqual({ effects: [effect], declined: [] })
  })

  it("declines a function of the database's, which can read or write", async () => {
    expect(await readBody('await sb.rpc("archive", { id })')).toEqual({
      effects: [],
      declined: ["sb.rpc effects-plugin:supabase:rpc"],
    })
  })
})

describe("scan — what else a Supabase project does", () => {
  it.each<[string, readonly string[], readonly string[]]>([
    [
      "files of a bucket",
      [
        'await sb.storage.from("avatars").upload("a.png", rows)',
        'await sb.storage.from("avatars").download("a.png")',
        'sb.storage.from("avatars").getPublicUrl("a.png")',
      ],
      [
        "storage.write sb.storage.from.upload storage.upload:avatars high",
        "storage.read sb.storage.from.download storage.download:avatars high",
      ],
    ],
    [
      "buckets",
      ['await sb.storage.createBucket("logs")', "await sb.storage.listBuckets()"],
      [
        "storage.write sb.storage.createBucket storage.createBucket:logs high",
        "storage.read sb.storage.listBuckets storage.listBuckets:* high",
      ],
    ],
    [
      "an edge function",
      ['await sb.functions.invoke("greet", { body: {} })'],
      ["network.http sb.functions.invoke functions.invoke:greet high"],
    ],
    [
      "its users, and not the session the client holds",
      [
        "await sb.auth.getSession()",
        "await sb.auth.getUser()",
        "await sb.auth.admin.deleteUser(id)",
      ],
      [
        "network.http sb.auth.getUser auth.getUser high",
        "network.http sb.auth.admin.deleteUser auth.deleteUser high",
      ],
    ],
    [
      "a realtime channel, chained or held",
      [
        'sb.channel("room").on("broadcast", { event: "a" }, () => {}).subscribe()',
        'const lobby = sb.channel("lobby")',
        'lobby.send({ type: "broadcast", event: "a" })',
      ],
      [
        "network.ws sb.channel.on.subscribe channel.subscribe:room high",
        "network.ws lobby.send channel.send:lobby high",
      ],
    ],
  ])("reads %s", async (_label, body, effects) => {
    expect(await readBody(...body)).toEqual({ effects, declined: [] })
  })
})

describe("scan — how a client is reached", () => {
  it("knows one by its type, and by what the module it is imported from makes", async () => {
    const files = {
      "src/db.ts": [
        'import { createClient } from "@supabase/supabase-js"',
        "export const db = createClient(url, key)",
      ],
      "src/a.ts": [
        'import type { SupabaseClient } from "@supabase/supabase-js"',
        'import { db } from "./db"',
        "export class Users {",
        "  constructor(private readonly client: SupabaseClient<Database>) {}",
        "  async sync(id: string) {",
        '    await this.client.from("users").select("id")',
        '    await db.storage.from("avatars").remove([id])',
        "    return Array.from(id)",
        "  }",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#Users.sync")).toEqual({
      effects: [
        "db.read this.client.from.select read:users high select.id",
        "storage.write db.storage.from.remove storage.remove:avatars high",
      ],
      declined: [],
    })
  })

  it("takes one a function of the workspace gives back by its name", async () => {
    const files = {
      "src/server.ts": [
        'import { createServerClient } from "@supabase/ssr"',
        "export async function createClient() {",
        "  return createServerClient(url, key, {})",
        "}",
      ],
      "src/a.ts": [
        'import { createClient } from "./server"',
        "export async function run(id: string) {",
        "  const supabase = await createClient()",
        '  await supabase.from("users").delete().eq("id", id)',
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#run")).toEqual({
      effects: ["db.write supabase.from.delete write:users medium eq"],
      declined: [],
    })
  })

  it("takes one a framework hands a route by its name, with no import in the file", async () => {
    const files = {
      "src/+page.server.ts": [
        "export const load = async ({ locals: { supabase } }) =>",
        '  supabase.from("countries").select("name")',
      ],
    }
    expect(await read(files, "ts:src/+page.server.ts#load")).toEqual({
      effects: ["db.read supabase.from.select read:countries medium select.name"],
      declined: [],
    })
  })

  it.each<[string, readonly string[], string]>([
    [
      "the call that made it",
      ['import { createClient as connect } from "redis"', "const client = connect()"],
      "id: string",
    ],
    ["its type", ['import type { Client } from "cassandra"'], "id: string, client: Client"],
  ])(
    "leaves a client another library has by %s alone, whatever it is called",
    async (_label, header, parameters) => {
      const files = {
        "src/a.ts": [
          'import { createClient } from "@supabase/supabase-js"',
          ...header,
          `export async function run(${parameters}) {`,
          '  await client.from("users").select("id")',
          "}",
        ],
      }
      expect(await read(files, "ts:src/a.ts#run")).toEqual({ effects: [], declined: [] })
    },
  )
})
