import type { LspServerConfig } from "@aburi/types"
import type { InitializeResult } from "vscode-languageserver-protocol"
import { createLspClient, errorMessage, isLspFailure, type LspClient } from "./client"
import type { CommandSearch } from "./command-search"
import { initializeInputOf, shutDown, startServer, whyNotInitialized } from "./startup"

export type LspServerProbe =
  | {
      readonly answered: true
      /** The `serverInfo` its answer named, as `<name> <version>`; `null` when it named none. */
      readonly serverInfo: string | null
      /** Why the server may still be running after it was asked to shut down, kill included; `null` once it is not. */
      readonly stranded: string | null
    }
  | { readonly answered: false; readonly reason: string }

/**
 * Starts the server `serverConfig` names as a scan with `lsp.enabled` starts it, asks it to
 * initialize, and shuts it down.
 */
export async function probeLspServer(
  serverConfig: LspServerConfig,
  workspaceRoot: string,
  search?: CommandSearch,
): Promise<LspServerProbe> {
  let client: LspClient
  try {
    client = createLspClient(
      await startServer(serverConfig, workspaceRoot, search === undefined ? {} : { search }),
    )
  } catch (error) {
    return { answered: false, reason: errorMessage(error) }
  }
  const input = initializeInputOf(serverConfig, workspaceRoot)
  const result = await client.initialize(input)
  const stranded = await shutDown(client)
  if (!isLspFailure(result)) return { answered: true, serverInfo: serverInfoOf(result), stranded }
  const reason = whyNotInitialized(result, client, input.timeoutMs)
  return {
    answered: false,
    reason:
      stranded === null
        ? reason
        : `${reason}; it could not be stopped (${stranded}), so it may still be running`,
  }
}

function serverInfoOf(result: InitializeResult): string | null {
  const info: unknown = result.serverInfo
  if (typeof info !== "object" || info === null) return null
  const { name, version } = info as { name?: unknown; version?: unknown }
  if (typeof name !== "string") return null
  return typeof version === "string" ? `${name} ${version}` : name
}
