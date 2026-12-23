import { type ChildProcess, spawn } from "node:child_process"
import { env, platform } from "node:process"
import {
  createMessageConnection,
  type MessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-jsonrpc/node"
import {
  type CommandSearch,
  commandSearchOf,
  findCommand,
  serverCommandSearch,
} from "./command-search"
import { messageDecoder } from "./message-decoder"

export interface SpawnedServer {
  process: ChildProcess
  connection: MessageConnection
  exited: Promise<number | null>
  spawnError: Promise<Error | null>
  /** What the server has written to stderr so far, up to its first few kilobytes. */
  stderrHead(): string
  killAfter(graceMs: number): Promise<void>
}

// A server that fails at start says why first; what follows is a stack, or a stream of log lines.
const STDERR_HEAD_BYTES = 4096

/**
 * A bare `command` is looked for in `cwd`'s installed commands, then on `PATH`, and spawned from
 * the file found; one found nowhere is handed to the system as written.
 */
export function spawnStdioServer(
  command: string,
  args: readonly string[],
  cwd: string,
  search: CommandSearch = commandSearchOf(env),
): SpawnedServer {
  const spawned = spawnedAs(
    findCommand(command, serverCommandSearch(cwd, search)) ?? command,
    platform,
  )
  const child = spawn(spawned.command, [...args], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
    shell: spawned.shell,
    windowsHide: true,
  })

  if (child.stdin === null || child.stdout === null) {
    child.kill()
    throw new Error(`Spawned LSP server "${command}" is missing stdin/stdout pipes.`)
  }

  const reader = new StreamMessageReader(child.stdout, { contentTypeDecoder: messageDecoder })
  const writer = new StreamMessageWriter(child.stdin)
  const connection = createMessageConnection(reader, writer)

  const stderrChunks: Buffer[] = []
  let stderrBytes = 0
  child.stderr?.on("data", (chunk: Buffer) => {
    if (stderrBytes >= STDERR_HEAD_BYTES) return
    stderrChunks.push(chunk)
    stderrBytes += chunk.length
  })

  let resolveSpawnError: (value: Error | null) => void = () => {}
  const spawnError = new Promise<Error | null>((resolvePromise) => {
    resolveSpawnError = resolvePromise
  })

  const exited = new Promise<number | null>((resolvePromise) => {
    let exitResolved = false
    child.once("exit", (code) => {
      if (exitResolved) return
      exitResolved = true
      resolveSpawnError(null)
      resolvePromise(code)
    })
    child.once("error", (error) => {
      if (exitResolved) return
      exitResolved = true
      resolveSpawnError(error instanceof Error ? error : new Error(String(error)))
      resolvePromise(null)
    })
  })

  return {
    process: child,
    connection,
    exited,
    spawnError,
    stderrHead: () => Buffer.concat(stderrChunks).subarray(0, STDERR_HEAD_BYTES).toString("utf8"),
    async killAfter(graceMs) {
      if (child.exitCode !== null) return
      await raceExit(exited, graceMs)
      if (child.exitCode !== null) return
      child.kill("SIGKILL")
      await raceExit(exited, graceMs)
    },
  }
}

async function raceExit(exited: Promise<number | null>, ms: number): Promise<void> {
  await new Promise<void>((resolvePromise) => {
    const timer = setTimeout(resolvePromise, ms)
    exited.then(() => {
      clearTimeout(timer)
      resolvePromise()
    })
  })
}

/**
 * Node spawns a `.cmd` / `.bat`, npm's shim for a language server on Windows, only through a
 * shell, which reads a space as the end of the command unless it is quoted; anything else is
 * spawned directly, so no shell reparses its arguments.
 */
export function spawnedAs(
  command: string,
  os: NodeJS.Platform,
): { readonly command: string; readonly shell: boolean } {
  const lowered = command.toLowerCase()
  if (os !== "win32" || !(lowered.endsWith(".cmd") || lowered.endsWith(".bat"))) {
    return { command, shell: false }
  }
  return { command: /\s/.test(command) ? `"${command}"` : command, shell: true }
}
