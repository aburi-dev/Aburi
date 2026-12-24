import type { LspServerConfig } from "@aburi/types"
import { errorMessage, type InitializeInput, type LspClient, SHUTDOWN_GRACE_MS } from "./client"
import type { CommandSearch } from "./command-search"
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

/** The server `serverConfig` names, looked for and started in `serverRoot`; or why it could not be. */
export async function startServer(
  serverConfig: LspServerConfig,
  serverRoot: string,
  search?: CommandSearch,
): Promise<SpawnedServer | Error> {
  let server: SpawnedServer
  try {
    server = spawnStdioServer(serverConfig.command, serverConfig.args ?? [], serverRoot, search)
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error))
  }
  const spawnError = await Promise.race([
    server.spawnError,
    delay(SPAWN_SETTLE_MS, false).then(() => null),
  ])
  return spawnError ?? server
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
