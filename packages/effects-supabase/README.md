# @aburi/effects-supabase

Supabase effect plugin for `@aburi/core`. Classifies what a call of a Supabase
client asks its project for: a table's rows, the files of a bucket, an edge
function, the project's users and its realtime channels.

```ts
const supabase = createClient(url, key)

await supabase.from("users").select("id, email").eq("team", team)
// db.read `supabase.from.select`, effects-plugin:supabase:read:users
// clauses `eq`, `select.email`, `select.id`
await supabase.storage.from("avatars").upload(path, file)
// storage.write `supabase.storage.from.upload`, effects-plugin:supabase:storage.upload:avatars
```

The clauses go into the IR beside the effect, so a `delete` that loses its `eq`
and an `upload` that gains an `upsert` are logic changes in `aburi diff`. They
are names and never values.

## Calls

| Part | Method | Effect |
|---|---|---|
| a table | `select` | `db.read` |
| a table | `insert`, `update`, `upsert`, `delete` | `db.write` |
| the database | `rpc(name, args, { get: true })` | `db.read` |
| `storage` | `getBucket`, `listBuckets`; `createBucket`, `updateBucket`, `emptyBucket`, `deleteBucket`, `purgeBucketCache` | `storage.read`; `storage.write` |
| a bucket | `download`, `list`, `listV2`, `info`, `exists`; `upload`, `uploadToSignedUrl`, `update`, `move`, `copy`, `remove`, `purgeCache`; `createSignedUrl`, `createSignedUrls`, `createSignedUploadUrl` | `storage.read`; `storage.write`; `network.http` |
| `functions` | `invoke` | `network.http` |
| `auth`, its `admin` and its `mfa` | what asks the server: `getUser`, `signInWithPassword`, `signOut`, `updateUser`, `deleteUser` … | `network.http` |
| a channel | `subscribe`, `send`, `track`, `untrack`, `unsubscribe`; `httpSend` | `network.ws`; `network.http` |

Any other `rpc` runs a function of the database's, which can write, so the
plugin declines it, and `aburi explain` lists it as
`effects-plugin:supabase:rpc`. `auth.getSession()` reads what the client holds
and `getPublicUrl()` builds an address, so neither is an effect.

## Clients

What the source declares places a client at `high`: what `createClient` of
`@supabase/supabase-js` gives, `createBrowserClient` or `createServerClient` of
`@supabase/ssr`, a value declared `SupabaseClient`, or what an imported name
holds. Where it declares nothing, a name holding the word `supabase` does, at
`medium` and in any file, since a framework hands a route its client with no
import (`locals.supabase`), and `client` and `channel` do in a file that
reaches the library.

## Known limitations

- **A filter added to a query a name holds is not a clause.** `query =
  query.eq("team", team)` beside `let query = supabase.from("users").select()`
  is not one of the `select`'s.
- **What a row-level policy lets through is not read.** It is in the database.

## Install

```bash
pnpm add -D @aburi/effects-supabase
```

## Usage

```ts
import { supabaseEffectsPlugin } from "@aburi/effects-supabase"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-supabase"] }
```

`aburi init` lists it for a workspace that depends on one of the packages above.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
