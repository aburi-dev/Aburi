import { env } from "node:process"
import type { LspServerConfig } from "@aburi/types"
import {
  errorMessage,
  failureReason,
  type InitializeInput,
  isLostServer,
  type LspClient,
  type LspFailure,
  SHUTDOWN_GRACE_MS,
} from "./client"
import {
  type CommandSearch,
  commandSearchOf,
  findCommand,
  isPath,
  serverCommandSearch,
} from "./command-search"
import { type SpawnedServer, spawnStdioServer } from "./transport"

const CLIENT_CAPABILITIES = {
  textDocument: {
    hover: { contentFormat: ["plaintext", "markdown"] },
    documentSymbol: { hierarchicalDocumentSymbolSupport: true },
    typeDefinition: { linkSupport: true },
    implementation: { linkSupport: true },
  },
  workspace: {},
} as const

const DEFAULT_INITIALIZE_TIMEOUT_MS = 10000

// A command that cannot be spawned says so within this; a server still running then has started.
const SPAWN_SETTLE_MS = 100

const SHUTDOWN_CALL_BUDGET_MS = SHUTDOWN_GRACE_MS * 3

export function initializeInputOf(
  serverConfig: LspServerConfig,
  workspaceRoot: string,
): InitializeInput {
  return {
    workspaceRoot,
    initializationOptions: serverConfig.initializationOptions ?? {},
    capabilities: CLIENT_CAPABILITIES,
    timeoutMs: serverConfig.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS,
  }
}

/** A language server's process, as it starts and once it has ended. */
export interface LspServerProcess {
  readonly pid: number
  readonly running: boolean
}

export type OnServerProcess = (process: LspServerProcess) => void

/**
 * The server `serverConfig` names, looked for and started in `serverRoot`. Throws an error whose
 * message says why it could not be, with the server as "it".
 */
export async function startServer(
  serverConfig: LspServerConfig,
  serverRoot: string,
  {
    search = commandSearchOf(env),
    onProcess,
  }: { search?: CommandSearch; onProcess?: OnServerProcess | undefined } = {},
): Promise<SpawnedServer> {
  const notStarted = (error: unknown): Error =>
    new Error(whyNotStarted(serverConfig, serverRoot, search, error), { cause: error })
  let server: SpawnedServer
  try {
    server = spawnStdioServer(serverConfig.command, serverConfig.args ?? [], serverRoot, search)
  } catch (error) {
    throw notStarted(error)
  }
  const { pid } = server.process
  if (onProcess !== undefined && pid !== undefined) {
    onProcess({ pid, running: true })
    void server.exited.then(() => onProcess({ pid, running: false }))
  }
  const spawnError = await Promise.race([
    server.spawnError,
    delay(SPAWN_SETTLE_MS, false).then(() => null),
  ])
  if (spawnError !== null) throw notStarted(spawnError)
  return server
}

function whyNotStarted(
  { command }: LspServerConfig,
  serverRoot: string,
  search: CommandSearch,
  error: unknown,
): string {
  if (!isPath(command) && findCommand(command, serverCommandSearch(serverRoot, search)) === null) {
    return "it is neither among the workspace root's installed commands (node_modules/.bin) nor on PATH"
  }
  return `it did not start: ${errorMessage(error)}`
}

/** Why `client`'s server did not initialize within `timeoutMs`, with the server as "it". */
export function whyNotInitialized(
  failure: LspFailure,
  client: LspClient,
  timeoutMs: number,
): string {
  const why = (): string => {
    if (failure.kind === "timeout") return `it did not answer initialize within ${timeoutMs}ms`
    if (isLostServer(failure)) return `${failure.message} before it answered initialize`
    return `initialize failed (${failureReason(failure)})`
  }
  return `${why()}${stderrNote(client)}`
}

/** The first line `client`'s server wrote to stderr, as a clause to end a reason with. */
export function stderrNote(client: LspClient): string {
  const first = client
    .stderrHead?.()
    .split(/\r?\n/)
    .find((line) => line.trim() !== "")
  return first === undefined ? "" : `; its stderr began: ${first.trim()}`
}

/** Shuts `client`'s server down; why it may still be running, or `null` once it is not. */
export async function shutDown(client: LspClient): Promise<string | null> {
  try {
    const answered = await Promise.race([
      client.shutdown().then(() => true),
      delay(SHUTDOWN_CALL_BUDGET_MS, true).then(() => false),
    ])
    return answered ? null : `no answer in ${SHUTDOWN_CALL_BUDGET_MS}ms`
  } catch (error) {
    return errorMessage(error)
  }
}

function delay(ms: number, unref: boolean): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms)
    if (unref) timer.unref?.()
  })
}
