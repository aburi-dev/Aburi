import type { EffectId } from "@aburi/types"

export interface Operation {
  readonly effectId: EffectId
  /** The argument that names what the call acts on, for a call whose arguments name one. */
  readonly names?: number
}

const reads: Operation = { effectId: "fs.read", names: 0 }
const writes: Operation = { effectId: "fs.write", names: 0 }
/** The second path a call takes is the one it writes. */
const writesSecond: Operation = { effectId: "fs.write", names: 1 }
const spawns: Operation = { effectId: "process.spawn", names: 0 }
const schedules: Operation = { effectId: "time.timer" }
const readsClock: Operation = { effectId: "time.now" }
const draws: Operation = { effectId: "random" }
const setsEnvironment: Operation = { effectId: "env.write" }

function operations(
  module: string,
  names: readonly string[],
  operation: Operation,
): [string, Operation][] {
  return names.map((name) => [`${module}.${name}`, operation])
}

const OPERATIONS: ReadonlyMap<string, Operation> = new Map<string, Operation>([
  ...operations(
    "fs",
    [
      "access",
      "createReadStream",
      "exists",
      "fstat",
      "glob",
      "lstat",
      "openAsBlob",
      "opendir",
      "read",
      "readFile",
      "readdir",
      "readlink",
      "readv",
      "realpath",
      "realpath.native",
      "realpathSync.native",
      "stat",
      "statfs",
      "watch",
      "watchFile",
      "pathExists",
      "readJSON",
      "readJson",
    ],
    reads,
  ),
  ...operations(
    "fs",
    [
      "appendFile",
      "chmod",
      "chown",
      "createWriteStream",
      "fchmod",
      "fchown",
      "ftruncate",
      "futimes",
      "lchmod",
      "lchown",
      "lutimes",
      "mkdir",
      "mkdtemp",
      "mkdtempDisposable",
      "rm",
      "rmdir",
      "truncate",
      "unlink",
      "utimes",
      "write",
      "writeFile",
      "writev",
      "createFile",
      "emptyDir",
      "emptydir",
      "ensureDir",
      "ensureFile",
      "mkdirp",
      "mkdirs",
      "outputFile",
      "outputJSON",
      "outputJson",
      "remove",
      "writeJSON",
      "writeJson",
    ],
    writes,
  ),
  ...operations(
    "fs",
    [
      "copyFile",
      "cp",
      "link",
      "rename",
      "symlink",
      "copy",
      "createLink",
      "createSymlink",
      "ensureLink",
      "ensureSymlink",
      "move",
    ],
    writesSecond,
  ),
  ...operations("child_process", ["exec", "execFile", "fork", "spawn"], spawns),
  ["cluster.fork", { effectId: "process.spawn" }],
  ["execa", spawns],
  ...operations(
    "execa",
    [
      "$",
      "$.s",
      "$.sync",
      "command",
      "execa",
      "execaCommand",
      "execaNode",
      "node",
      "shell",
      "sync",
    ],
    spawns,
  ),
  ["zx.$", spawns],
  ["zx.$.sync", spawns],
  ["cross-spawn", spawns],
  ["cross-spawn.spawn", spawns],
  ["cross-spawn.sync", spawns],
  ["process.exit", { effectId: "process.exit", names: 0 }],
  ["process.abort", { effectId: "process.exit" }],
  ["process.kill", { effectId: "process.signal", names: 1 }],
  ["process.loadEnvFile", setsEnvironment],
  ["dotenv.config", setsEnvironment],
  ["dotenv.configDotenv", setsEnvironment],
  ["setImmediate", schedules],
  ["setInterval", schedules],
  ["setTimeout", schedules],
  ...operations(
    "timers/promises",
    ["scheduler.wait", "setImmediate", "setInterval", "setTimeout"],
    schedules,
  ),
  ["Date.now", readsClock],
  ["performance.now", readsClock],
  ["process.hrtime", readsClock],
  ["process.hrtime.bigint", readsClock],
  ...operations(
    "Temporal.Now",
    ["instant", "plainDateISO", "plainDateTimeISO", "plainTimeISO", "zonedDateTimeISO"],
    readsClock,
  ),
  ["Math.random", draws],
  ...operations(
    "crypto",
    ["getRandomValues", "randomBytes", "randomFill", "randomInt", "randomUUID"],
    draws,
  ),
])

/** What calling a function of the platform does, by its name there; `null` for one with no effect. */
export function operationOf(name: string): Operation | null {
  return OPERATIONS.get(name) ?? OPERATIONS.get(name.replace(/Sync$/, "")) ?? null
}

/** What `open` of `node:fs/promises` gives. */
export const FILE_HANDLE = "fs.FileHandle"

/** The methods of a file handle, by what they do. */
const HANDLE_METHODS: ReadonlyMap<string, Operation["effectId"]> = new Map([
  ...[
    "createReadStream",
    "read",
    "readFile",
    "readLines",
    "readableWebStream",
    "readv",
    "stat",
  ].map((name) => [name, "fs.read"] as const),
  ...[
    "appendFile",
    "chmod",
    "chown",
    "createWriteStream",
    "truncate",
    "utimes",
    "write",
    "writeFile",
    "writev",
  ].map((name) => [name, "fs.write"] as const),
])

/** The effect a method of what a call or a class of the platform gives has. */
export function methodEffectOf(maker: string, method: string): EffectId | null {
  if (maker === FILE_HANDLE) return HANDLE_METHODS.get(method) ?? null
  if (WEB_SOCKETS.has(maker)) return SOCKET_MESSAGES.has(method) ? "network.ws" : null
  if (method !== "kill") return null
  const isChild = maker === "child_process.ChildProcess"
  return isChild || operationOf(maker)?.effectId === "process.spawn" ? "process.signal" : null
}

/** The class a socket is constructed from: the global one, and what the `ws` package exports. */
export const WEB_SOCKETS: ReadonlySet<string> = new Set(["WebSocket", "ws", "ws.WebSocket"])

const SOCKET_MESSAGES: ReadonlySet<string> = new Set(["ping", "pong", "send"])
