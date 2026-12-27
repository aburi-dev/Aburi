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
  /** What each argument says of what is asked, in order; `null` for one that only names a subject. */
  readonly asks: Asks
}

type Asks = readonly ("columns" | "values" | "options" | null)[]
type Calls = Readonly<Record<string, SupabaseCall>>

function calls(effectId: EffectId, part: string, names: string, asks: Asks = []): Calls {
  return Object.fromEntries(
    names.split(" ").map((name) => [name, { effectId, evidence: `${part}.${name}`, asks }]),
  )
}

const WRITES_ROWS = { effectId: "db.write", evidence: "write" } as const
const ASKS_ROWS = ["values", "options"] as const
/** The options of a call that takes as many arguments before them, each a name, an id or a file. */
const optionsAfter = (count: number): Asks => [
  ...Array.from({ length: count }, () => null),
  "options",
]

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
    ...calls("storage.read", "storage", "getBucket getBucketLifecycle"),
    ...calls("storage.read", "storage", "listBuckets", optionsAfter(0)),
    ...calls("storage.write", "storage", "deleteBucket deleteBucketLifecycle emptyBucket"),
    ...calls(
      "storage.write",
      "storage",
      "createBucket purgeBucketCache updateBucket updateBucketLifecycle",
      optionsAfter(1),
    ),
  },
  files: {
    ...calls("storage.read", "storage", "download exists info list", optionsAfter(1)),
    ...calls("storage.read", "storage", "listV2", optionsAfter(0)),
    ...calls("storage.write", "storage", "purgeCache", optionsAfter(1)),
    ...calls("storage.write", "storage", "remove"),
    ...calls("storage.write", "storage", "copy move update upload", optionsAfter(2)),
    ...calls("storage.write", "storage", "uploadToSignedUrl", optionsAfter(3)),
    // The server signs an address; `getPublicUrl` spells one itself.
    ...calls("network.http", "storage", "createSignedUrl createSignedUrls", optionsAfter(2)),
    ...calls("network.http", "storage", "createSignedUploadUrl", optionsAfter(1)),
  },
  functions: calls("network.http", "functions", "invoke", optionsAfter(1)),
  // `getSession` reads what the client holds, and `signInWithOAuth` sends the browser elsewhere.
  auth: {
    ...calls(
      "network.http",
      "auth",
      "exchangeCodeForSession getUser getUserById getUserIdentities listFactors reauthenticate " +
        "unlinkIdentity",
    ),
    ...calls(
      "network.http",
      "auth",
      "challenge challengeAndVerify createUser deleteFactor enroll generateLink linkIdentity " +
        "refreshSession resend setSession signIn signInAnonymously signInWithIdToken " +
        "signInWithOtp signInWithPassword signInWithSSO signUp unenroll updateUser verify " +
        "verifyOtp",
      ASKS_ROWS,
    ),
    ...calls("network.http", "auth", "updateUserById", [null, "values"]),
    ...calls(
      "network.http",
      "auth",
      "listUsers registerPasskey signInWithPasskey signOut",
      optionsAfter(0),
    ),
    ...calls(
      "network.http",
      "auth",
      "deleteUser getClaims inviteUserByEmail resetPasswordForEmail",
      optionsAfter(1),
    ),
  },
  realtime: calls("network.ws", "realtime", "connect disconnect"),
  channel: {
    ...calls("network.ws", "channel", "subscribe unsubscribe"),
    ...calls("network.ws", "channel", "send track", ASKS_ROWS),
    ...calls("network.ws", "channel", "untrack", optionsAfter(0)),
    ...calls("network.http", "channel", "httpSend", [null, "values", "options"]),
  },
}

export function supabaseCallOf(role: SupabaseRole, method: string): SupabaseCall | null {
  const own = CALLS[role]
  return Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

/** The method that calls a function of the database's, which reads or writes as it was written to. */
export const RUNS_DATABASE_FUNCTION = "rpc"
/** A function called by `GET`, which runs in a transaction that cannot write. */
export const READS_BY_FUNCTION: SupabaseCall = {
  effectId: "db.read",
  evidence: "rpc",
  asks: [null, "values", "options"],
}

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
