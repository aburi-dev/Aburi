import { requestClauses } from "@aburi/plugin-registry/clauses"
import {
  packagePathOf,
  receiverRootLength,
  spelledArgument,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { joinedUrl } from "@aburi/plugin-registry/requests"
import {
  type CallArguments,
  type CallCandidate,
  COMPUTED_TARGET_SEGMENT,
  type Confidence,
} from "@aburi/types"
import { HONO_CLIENT_MODULE } from "./clients"
import { madeClientOf, type SourceCall } from "./made-client"
import type { ReadRequest } from "./read-request"

const HONO_CLIENT_FACTORY = "hc"

const WEB_SOCKET_TERMINAL = "$ws"

/** The terminals of a Hono client's chain that give back the URL or the path and send nothing. */
const SPELLING_TERMINALS: ReadonlySet<string> = new Set(["$url", "$path"])

const TERMINAL = /^\$[a-z]+$/

/** The terminals a chain is told by where nothing the source says places its client. */
const REQUEST_TERMINALS: ReadonlySet<string> = new Set([
  "$get",
  "$post",
  "$put",
  "$patch",
  "$delete",
  "$options",
  "$head",
])

/** `client.users[":id"].$get()`: the keys between the client and the terminal spell the path. */
export function readHonoClientCall(source: SourceCall): ReadRequest | null {
  const { call, segments } = source
  const terminal = segments.at(-1) ?? ""
  if (!TERMINAL.test(terminal) || SPELLING_TERMINALS.has(terminal)) return null
  const client = honoClientOf(source, terminal)
  if (client === null) return null
  const keys = writtenKeys(segments, call.computedKeys).slice(client.length, -1)
  const webSocket = terminal === WEB_SOCKET_TERMINAL
  return {
    method: webSocket ? "GET" : terminal.slice(1).toUpperCase(),
    url: client.base === "" ? pathOf(keys) : joinedUrl(client.base, pathOf(keys)),
    clauses: honoClauses(call),
    confidence: client.confidence,
    ...(webSocket ? { webSocket } : {}),
  }
}

interface HonoClient {
  /** The URL the client is made for, `null` where the source does not spell it. */
  readonly base: string | null
  /** How many of the target's segments name the client. */
  readonly length: number
  readonly confidence: Confidence
}

function honoClientOf(source: SourceCall, terminal: string): HonoClient | null {
  const { call, segments, ctx, origin } = source
  const made = madeClientOf(source)
  if (made?.maker?.source === HONO_CLIENT_MODULE && isFactory(made.maker.path)) {
    const length = segments.length - made.members.length
    return { base: baseOf(made.args), length, confidence: "high" }
  }
  const head = call.localHead === true ? null : packagePathOf(ctx.file.imports, segments[0], origin)
  if (head?.source === HONO_CLIENT_MODULE && isFactory(head.path)) {
    return { base: null, length: 1, confidence: "high" }
  }
  // The server's module commonly hands out a function that calls `hc` for its own routes, to spare
  // the client's editor working out their types.
  const length = receiverRootLength(segments, call)
  const named =
    ctx.frameworks?.includes("hono") === true &&
    REQUEST_TERMINALS.has(terminal) &&
    segments.length > length &&
    !isHandedText(call)
  return named ? { base: null, length, confidence: "medium" } : null
}

// `undefined` in the input's place is how a call reaches the client's options after it.
function isHandedText(call: CallCandidate): boolean {
  return call.literalArgs[0] !== "undefined" && spelledArgument(call, 0) !== null
}

function isFactory(path: readonly string[]): boolean {
  return path.join(".") === HONO_CLIENT_FACTORY
}

function baseOf(args: CallArguments | undefined): string | null {
  return args === undefined ? null : spelledArgument(args, 0, { whole: true })
}

/** Each segment as the source writes it, `null` for a key its brackets do not spell. */
function writtenKeys(
  segments: readonly string[],
  computedKeys: CallCandidate["computedKeys"] = [],
): (string | null)[] {
  let computed = 0
  return segments.map((segment) =>
    segment === COMPUTED_TARGET_SEGMENT ? (computedKeys[computed++] ?? null) : segment,
  )
}

/** The path the client requests: a last `index` names what the path before it serves. */
function pathOf(keys: readonly (string | null)[]): string {
  const path = keys.at(-1) === "index" ? keys.slice(0, -1) : keys
  const segments = path.flatMap((key) => (key === null ? [UNSPELLED] : key.split("/")))
  return `/${segments
    .filter((segment) => segment.length > 0)
    .map((segment) => (segment.startsWith(":") ? UNSPELLED : segment))
    .join("/")}`
}

/** The headers of the first argument are its `header`; those of the second, the client's options. */
function honoClauses(call: CallCandidate): string[] {
  const outlines = call.outlineArgs?.map((outline) => {
    if (outline === null || !Object.hasOwn(outline.members, "header")) return outline
    const { header = null, ...members } = outline.members
    return { ...outline, members: { ...members, headers: header } }
  })
  const read = outlines === undefined ? call : { ...call, outlineArgs: outlines }
  return [...new Set([...requestClauses(read, 0), ...requestClauses(call, 1)])]
}
