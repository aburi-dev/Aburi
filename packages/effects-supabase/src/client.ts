import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import { type ImportGate, identifierWords } from "@aburi/plugin-registry/plugin-input"
import type { EffectId } from "@aburi/types"

/**
 * What an object of the client library is:
 * - `library`: a module, whose functions and classes make the rest.
 * - `client`: what `createClient` gives, or its database part under another schema.
 * - `table`: what `from("users")` gives, whose first method says what the query does.
 * - `query`: a query that method opened, which the methods after it narrow.
 * - `storage`, `files`: the buckets of a project, and the files of one.
 * - `functions`, `auth`, `channel`: its edge functions, its users, and a realtime channel.
 */
export type SupabaseRole =
  | "library"
  | "client"
  | "table"
  | "query"
  | "storage"
  | "files"
  | "functions"
  | "auth"
  | "realtime"
  | "channel"

export interface SupabaseCall {
  readonly effectId: EffectId
  /** What the evidence names the call by, before the table, the bucket or the function it is of. */
  readonly evidence: string
  /** What each argument says of the query, in order. */
  readonly asks?: readonly ("columns" | "values" | "options")[]
}

type Calls = Readonly<Record<string, SupabaseCall>>

function calls(effectId: EffectId, part: string, names: string): Calls {
  return Object.fromEntries(
    names.split(" ").map((name) => [name, { effectId, evidence: `${part}.${name}` }]),
  )
}

const WRITES_ROWS = { effectId: "db.write", evidence: "write" } as const
const ASKS_ROWS = ["values", "options"] as const

const CALLS: Readonly<Record<SupabaseRole, Calls>> = {
  library: {},
  client: {},
  table: {
    select: { effectId: "db.read", evidence: "read", asks: ["columns", "options"] },
    insert: { ...WRITES_ROWS, asks: ASKS_ROWS },
    update: { ...WRITES_ROWS, asks: ASKS_ROWS },
    upsert: { ...WRITES_ROWS, asks: ASKS_ROWS },
    delete: { ...WRITES_ROWS, asks: ["options"] },
  },
  query: {},
  storage: {
    ...calls("storage.read", "storage", "getBucket getBucketLifecycle listBuckets"),
    ...calls(
      "storage.write",
      "storage",
      "createBucket deleteBucket deleteBucketLifecycle emptyBucket updateBucket " +
        "updateBucketLifecycle",
    ),
  },
  files: {
    ...calls("storage.read", "storage", "download exists info list"),
    ...calls("storage.write", "storage", "copy move remove update upload uploadToSignedUrl"),
  },
  functions: calls("network.http", "functions", "invoke"),
  // `getSession` reads what the client holds, and `signInWithOAuth` sends the browser elsewhere.
  auth: calls(
    "network.http",
    "auth",
    "challenge challengeAndVerify createUser deleteFactor deleteUser enroll " +
      "exchangeCodeForSession generateLink getClaims getUser getUserById getUserIdentities " +
      "inviteUserByEmail linkIdentity listFactors listUsers reauthenticate refreshSession " +
      "registerPasskey resend resetPasswordForEmail setSession signIn signInAnonymously " +
      "signInWithIdToken signInWithOtp signInWithPasskey signInWithPassword signInWithSSO " +
      "signOut signUp unenroll unlinkIdentity updateUser updateUserById verify verifyOtp",
  ),
  realtime: calls("network.ws", "realtime", "connect disconnect"),
  channel: {
    ...calls("network.ws", "channel", "send subscribe track unsubscribe untrack"),
    ...calls("network.http", "channel", "httpSend"),
  },
}

export function supabaseCallOf(role: SupabaseRole, method: string): SupabaseCall | null {
  const own = CALLS[role]
  return Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

/** The method that calls a function of the database's, which reads or writes as it was written to. */
export const RUNS_DATABASE_FUNCTION = "rpc"

/** What each object's members hold or give back, beside the calls above. */
const GIVES: Readonly<Record<SupabaseRole, Readonly<Record<string, SupabaseRole | null>>>> = {
  library: {
    default: "library",
    SupabaseClient: "client",
    createBrowserClient: "client",
    createClient: "client",
    createServerClient: "client",
    createClientComponentClient: "client",
    createMiddlewareClient: "client",
    createPagesBrowserClient: "client",
    createPagesServerClient: "client",
    createRouteHandlerClient: "client",
    createServerActionClient: "client",
    createServerComponentClient: "client",
    createServerSupabaseClient: "client",
    createSupabaseClient: "client",
    serverSupabaseClient: "client",
    serverSupabaseServiceRole: "client",
    useSupabaseClient: "client",
    PostgrestClient: "client",
    PostgrestQueryBuilder: "table",
    PostgrestFilterBuilder: "query",
    PostgrestTransformBuilder: "query",
    StorageClient: "storage",
    FunctionsClient: "functions",
    RealtimeClient: "realtime",
    RealtimeChannel: "channel",
  },
  client: {
    [RUNS_DATABASE_FUNCTION]: null,
    auth: "auth",
    channel: "channel",
    from: "table",
    functions: "functions",
    realtime: "realtime",
    schema: "client",
    storage: "storage",
  },
  table: { select: "query", insert: "query", update: "query", upsert: "query", delete: "query" },
  query: {},
  storage: { from: "files" },
  files: {},
  functions: {},
  auth: { admin: "auth", mfa: "auth" },
  realtime: { channel: "channel" },
  channel: { on: "channel", subscribe: "channel" },
}

function membersOf(role: SupabaseRole): Readonly<Record<string, SupabaseRole | null>> {
  const own = Object.keys(CALLS[role]).map((method): [string, null] => [method, null])
  return { ...Object.fromEntries(own), ...GIVES[role] }
}

/** The packages whose exports make a client, or a part of one. */
export const SUPABASE_PACKAGES_LIST: readonly string[] = [
  "@supabase/supabase-js",
  "@supabase/ssr",
  "@supabase/auth-helpers-nextjs",
  "@supabase/auth-helpers-react",
  "@supabase/auth-helpers-remix",
  "@supabase/auth-helpers-sveltekit",
  "@supabase/postgrest-js",
  "@supabase/storage-js",
  "@supabase/functions-js",
  "@supabase/realtime-js",
  "@nuxtjs/supabase",
]

// Nuxt's module hands a server its client under a name of the app's own.
const MODULES: ReadonlySet<string> = new Set([...SUPABASE_PACKAGES_LIST, "#supabase/server"])

const isSupabase = (name: string): boolean => identifierWords(name).includes("supabase")

function roleNamed(name: string): SupabaseRole | null {
  if (isSupabase(name)) return "client"
  const last = identifierWords(name).at(-1)
  if (last === "client") return "client"
  return last === "channel" ? "channel" : null
}

// A framework hands a route its client with no import in sight, `locals.supabase`, and the name is
// nothing else's. `client` and `channel` are.
const ANYWHERE: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached", null])
const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

export const SUPABASE: LibraryModel<SupabaseRole> = {
  module: (source) => (MODULES.has(source) ? "library" : null),
  members: {
    library: membersOf("library"),
    client: membersOf("client"),
    table: membersOf("table"),
    query: membersOf("query"),
    storage: membersOf("storage"),
    files: membersOf("files"),
    functions: membersOf("functions"),
    auth: membersOf("auth"),
    realtime: membersOf("realtime"),
    channel: membersOf("channel"),
  },
  named: roleNamed,
  gates: (name) => (isSupabase(name) ? ANYWHERE : REACHED),
}
