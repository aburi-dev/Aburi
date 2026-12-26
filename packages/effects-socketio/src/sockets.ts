import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  membersOfRole,
} from "@aburi/plugin-registry/plugin-input"

/**
 * What an object of the library's is: the server's module or the client's, a server or a namespace
 * of one, whose `emit` reaches every socket or a room of them, or one socket.
 */
export type SocketRole = "servers" | "clients" | "server" | "socket"

/** The modules that make a server, and those that make a socket of a client's. */
export const SOCKETIO_SERVER_PACKAGE = "socket.io"
export const SOCKETIO_CLIENT_PACKAGE = "socket.io-client"

const CLIENT_MODULES: ReadonlySet<string> = new Set([
  SOCKETIO_CLIENT_PACKAGE,
  `${SOCKETIO_CLIENT_PACKAGE}/debug`,
  `${SOCKETIO_CLIENT_PACKAGE}/with-bundle`,
])

function moduleRole(source: string): SocketRole | null {
  if (source === SOCKETIO_SERVER_PACKAGE) return "servers"
  return CLIENT_MODULES.has(source) ? "clients" : null
}

/** The members that say which sockets a message goes to, or how, and give back what sends it. */
export const SCOPES: ReadonlySet<string> = new Set([
  "broadcast",
  "compress",
  "except",
  "in",
  "local",
  "of",
  "timeout",
  "to",
  "volatile",
])

// What answers a message is what its handler was given, no socket.
const SENDS: ReadonlySet<string> = new Set([
  "disconnect",
  "disconnectSockets",
  "emit",
  "emitWithAck",
  "send",
  "serverSideEmit",
  "serverSideEmitWithAck",
  "write",
])
const CONNECTS: ReadonlySet<string> = new Set(["connect", "open"])

const EMITS: ReadonlySet<string> = new Set(["emit", "emitWithAck"])
const EMITS_TO_SERVERS: ReadonlySet<string> = new Set(["serverSideEmit", "serverSideEmitWithAck"])

/** The methods that hang a handler on a server or a socket, and give it back. */
const HANDLED = [...EMITTER_METHODS, "offAny", "onAny", "prependAny", "use"] as const

const itself = <Role extends SocketRole>(role: Role): Readonly<Record<string, Role>> =>
  membersOfRole(role, [...SCOPES, ...HANDLED])

const ends: Record<string, null> = Object.fromEntries(
  [...SENDS, ...CONNECTS].map((method) => [method, null]),
)

const SERVER_MEMBERS = {
  ...ends,
  ...itself("server"),
  attach: "server",
  listen: "server",
  sockets: "server",
} as const

/** What a call sends: its method, and for one that names an event, that it does. */
export interface SocketCall {
  readonly method: string
  readonly namesEvent: boolean
}

export function socketCallOf(role: SocketRole, method: string): SocketCall | null {
  if (role === "clients") return null
  if (emits(method)) return { method, namesEvent: true }
  const sends = SENDS.has(method) || (role === "socket" && CONNECTS.has(method))
  return sends ? { method, namesEvent: false } : null
}

const CONNECTORS: ReadonlySet<string> = new Set(["connect", "default", "io", "lookup"])

/** Whether calling an export of the client's module opens a socket: `io(url)`. */
export function opensSocket(source: string, path: readonly string[]): boolean {
  const [name = "default", ...rest] = path
  return CLIENT_MODULES.has(source) && rest.length === 0 && CONNECTORS.has(name)
}

const LAST_WORDS: ReadonlyMap<string, SocketRole> = new Map<string, SocketRole>([
  ["io", "server"],
  ["namespace", "server"],
  ["nsp", "server"],
  ["socket", "socket"],
])

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])
const ANYWHERE: ReadonlySet<ImportGate> = new Set<ImportGate>([...REACHED, null])

const emits = (method: string | null): boolean =>
  method !== null && (EMITS.has(method) || EMITS_TO_SERVERS.has(method))

export const SOCKETIO: LibraryModel<SocketRole> = {
  module: moduleRole,
  members: {
    servers: {
      default: "server",
      BroadcastOperator: "server",
      Namespace: "server",
      RemoteSocket: "socket",
      Server: "server",
      Socket: "socket",
      listen: "server",
    },
    clients: {
      default: "socket",
      Socket: "socket",
      connect: "socket",
      io: "socket",
      lookup: "socket",
    },
    server: SERVER_MEMBERS,
    socket: {
      ...ends,
      ...itself("socket"),
      broadcast: "server",
      connect: "socket",
      in: "server",
      open: "socket",
      to: "server",
    },
  },
  named: (name) => LAST_WORDS.get(identifierWords(name).at(-1) ?? "") ?? null,
  // A route is handed the server under this name, `req.io` or `app.get("io")`, with no import. A
  // console or a stream is called `io` too, but emits nothing.
  gates: (name, method) => (name === "io" && emits(method) ? ANYWHERE : REACHED),
}
