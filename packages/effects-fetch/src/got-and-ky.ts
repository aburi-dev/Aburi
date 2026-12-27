import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  assertNonEmptySegments,
  exportedNamesOf,
  headMayBeImported,
  importedReceiverOf,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import {
  joinedUrl,
  type RequestOption,
  requestOption,
  statedOption,
} from "@aburi/plugin-registry/requests"
import type { CallArguments, CallCandidate, CallSiteRef, ImportEdge } from "@aburi/types"
import { GOT_MODULE, KY_MODULE, KY_UNIVERSAL_MODULE } from "./clients"
import { makingCallOf, type SourceCall, typedClientOf } from "./made-client"
import type { ReadRequest } from "./read-request"

/** A client whose methods are named for HTTP's, and whose instances are made from one another. */
interface AliasedClient {
  /** The name the client is exported by beside `default`, and the type of it and its instances. */
  readonly name: string
  readonly type: string
  /** The members that make an instance, and whether it keeps what the one it is made from has. */
  readonly makers: ReadonlyMap<string, "keeps" | "drops">
  /** The option that leads a URL, by each name it has had. */
  readonly prefixes: readonly string[]
  /** The option a URL is resolved against as a link on a page is. */
  readonly base: string | null
  /** What a request is sent through beside the client itself, `got.stream.post(url)`. */
  readonly ways: ReadonlySet<string>
  /** Whether it is handed a `Request` too, which carries a method of its own. */
  readonly takesRequest: boolean
}

const GOT: AliasedClient = {
  name: "got",
  type: "Got",
  makers: new Map([["extend", "keeps"]]),
  prefixes: ["prefixUrl"],
  base: null,
  ways: new Set(["stream", "paginate", "paginate.all", "paginate.each"]),
  takesRequest: false,
}

const KY: AliasedClient = {
  name: "ky",
  type: "KyInstance",
  makers: new Map([
    ["create", "drops"],
    ["extend", "keeps"],
  ]),
  prefixes: ["prefix", "prefixUrl"],
  base: "baseUrl",
  ways: new Set(),
  takesRequest: true,
}

const CLIENTS: ReadonlyMap<string, AliasedClient> = new Map([
  [GOT_MODULE, GOT],
  [KY_MODULE, KY],
  [KY_UNIVERSAL_MODULE, KY],
])

const ALIASES: ReadonlySet<string> = new Set([
  "delete",
  "get",
  "head",
  "patch",
  "post",
  "put",
  "query",
])

const WHOLE = { whole: true } as const

interface ReachedClient {
  readonly client: AliasedClient
  /** What an instance was made with, the latest first, `undefined` where the source does not say. */
  readonly defaults: readonly (CallArguments | undefined)[]
  readonly members: readonly string[]
}

/** `got.post(url, options)` and `ky(url, options)`, and the same through an instance of either. */
export function readGotOrKyCall(source: SourceCall): ReadRequest | null {
  const reached = clientOf(source)
  if (reached === null) return null
  const { client, defaults, members } = reached
  const last = members.at(-1) ?? ""
  const alias = ALIASES.has(last) ? last : null
  const way = (alias === null ? members : members.slice(0, -1)).join(".")
  if (way !== "" && !client.ways.has(way)) return null
  const { call } = source
  const at = optionsAlone(call) ? 0 : 1
  const url = at === 0 ? textOf(requestOption(call, 0, "url")) : spelledArgument(call, 0, WHOLE)
  const stated = (name: string): RequestOption => {
    const own = requestOption(call, at, name)
    return typeof own === "object" ? own : defaultOption(defaults, name)
  }
  const unsaid = url === null && at === 1 && (client.takesRequest || call.argumentCount < 2)
  const method = alias ?? methodOf(call, at, defaults, unsaid ? UNSPELLED : "GET")
  return {
    method: method.toUpperCase(),
    url: url === null ? UNSPELLED : urlOf(client, url, stated),
    clauses: requestClauses(call, at),
    confidence: "high",
  }
}

/** Whether the options come first, with no URL before them: `got({ prefixUrl })`. */
function optionsAlone(call: CallCandidate): boolean {
  return (call.objectArgs?.[0] ?? call.openObjectArgs?.[0] ?? null) !== null
}

function textOf(option: RequestOption): string | null {
  return typeof option === "object" ? option.text : null
}

// An instance is made for its base and its headers, so one whose options go unsaid leaves the
// method what a call of the client itself sends.
function methodOf(
  call: CallCandidate,
  at: number,
  defaults: ReachedClient["defaults"],
  unstated: string,
): string {
  const byDefault = textOf(defaultOption(defaults, "method")) ?? unstated
  return statedOption(requestOption(call, at, "method"), byDefault) || unstated
}

/** An option an instance was made with, its text `null` where what it was made with goes unsaid. */
function defaultOption(defaults: ReachedClient["defaults"], name: string): RequestOption {
  for (const args of defaults) {
    if (args === undefined) return { text: null }
    // `extend` takes several, each over the ones before it.
    for (let index = args.argumentCount - 1; index >= 0; index--) {
      const option = requestOption(args, index, name)
      if (option === "unread") return { text: null }
      if (option !== "absent") return option
    }
  }
  return "absent"
}

function urlOf(
  { prefixes, base }: AliasedClient,
  url: string,
  stated: (name: string) => RequestOption,
): string {
  const prefix = prefixes.map(stated).find((option) => typeof option === "object")
  const prefixed = prefix === undefined || prefix.text === "" ? url : joinedUrl(prefix.text, url)
  const against = base === null ? "absent" : stated(base)
  return typeof against === "object" ? resolvedUrl(against.text, prefixed) : prefixed
}

/** The origin of a base, and the directory of its path, which a relative URL is under. */
const BASE_PARTS = /^((?:[a-z][a-z\d+\-.]*:)?\/\/[^/?#]*)?([^?#]*\/)?/i

function resolvedUrl(base: string | null, url: string): string {
  if (base === null || /^(?:[a-z][a-z\d+\-.]*:)?\/\//i.test(url)) return joinedUrl(base, url)
  const [, origin = "", directory = "/"] = BASE_PARTS.exec(base) ?? []
  if (url.startsWith("/")) return `${origin}${url}`
  return joinedUrl(`${origin}${directory}`, url.replace(/^(?:\.\/)+/, ""))
}

type Instance = Pick<ReachedClient, "client" | "defaults">

function clientOf(source: SourceCall): ReachedClient | null {
  const { call, segments, ctx, origin } = source
  const { imports } = ctx.file
  const typed = typedClientOf(source)
  const ofType = typed === null ? undefined : CLIENTS.get(typed.type.source)
  if (typed !== null && ofType?.type === typed.type.path.join(".")) {
    return { client: ofType, defaults: [undefined], members: typed.members }
  }
  if (headMayBeImported(call)) {
    const exported = exportedClient(packagePathOf(imports, call.target, origin))
    if (exported !== null) return { ...exported, defaults: [] }
    const imported = importedInstance(segments, imports, origin)
    if (imported !== null) return imported
  }
  const making = makingCallOf(source)
  const instance = making === null ? null : madeInstance(making.made, imports, origin)
  return making === null || instance === null ? null : { ...instance, members: making.members }
}

/** The client a package exports, by either of its names or whole, and the members read off it. */
function exportedClient(
  path: PackagePath | null,
): Pick<ReachedClient, "client" | "members"> | null {
  const client = path === null ? undefined : CLIENTS.get(path.source)
  if (path === null || client === undefined) return null
  const names = exportedNamesOf(path.path)
  return { client, members: names[0] === client.name ? names.slice(1) : names }
}

/** The instance a module of the workspace exports, with what the call that made it was handed. */
function importedInstance(
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): ReachedClient | null {
  const imported = importedReceiverOf(imports, segments, origin)
  if (imported?.value.call === undefined) return null
  const exported = exportedClient(packagePathOfReference(imported.value.call))
  if (exported === null || exported.members.length === 0) return null
  const { client, members: makers } = exported
  if (!makers.every((member) => client.makers.has(member))) return null
  // `got.extend(a).extend(b)` hands on what the last was given alone.
  const keeps = makers.length > 1 && client.makers.get(makers.at(-1) ?? "") === "keeps"
  const defaults = [imported.value.args, ...(keeps ? [undefined] : [])]
  return { client, defaults, members: imported.members }
}

/** The instance a call of the file makes, from the client itself or from another instance. */
function madeInstance(
  made: CallSiteRef,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Instance | null {
  const { segments, last: maker } = assertNonEmptySegments(made.target, origin)
  const from = instanceMadeFrom(made, segments, imports, origin)
  const makes = from?.client.makers.get(maker)
  if (from === null || makes === undefined) return null
  return { client: from.client, defaults: [made.args, ...(makes === "keeps" ? from.defaults : [])] }
}

function instanceMadeFrom(
  made: CallSiteRef,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Instance | null {
  if (made.receiverCall !== undefined) return madeInstance(made.receiverCall, imports, origin)
  const exported = exportedClient(packagePathOf(imports, made.target, origin))
  if (exported !== null) return exported.members.length === 1 ? { ...exported, defaults: [] } : null
  const imported = importedInstance(segments, imports, origin)
  return imported?.members.length === 1 ? imported : null
}
