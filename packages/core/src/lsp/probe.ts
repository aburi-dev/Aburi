import { env } from "node:process"
import type { LspServerConfig } from "@aburi/types"
import type { InitializeResult } from "vscode-languageserver-protocol"
import { createLspClient, failureReason, isLspFailure, type LspFailure } from "./client"
import {
  type CommandSearch,
  commandSearchOf,
  findCommand,
  isPath,
  serverCommandSearch,
} from "./command-search"
import { initializeInputOf, shutDown, startServer } from "./startup"
import type { SpawnedServer } from "./transport"

export type LspServerProbe =
  | {
      readonly answered: true
      /** The `serverInfo` its answer named, as `<name> <version>`; `null` when it named none. */
      readonly serverInfo: string | null
      /** Why the server may still be running after it was asked to shut down, kill included; `null` once it is not. */
      readonly stranded: string | null
    }
  | { readonly answered: false; readonly reason: string }

type Outcome =
  | { readonly kind: "answer"; readonly result: InitializeResult | LspFailure }
  | { readonly kind: "exit"; readonly code: number | null }

/**
 * Starts the server `serverConfig` names as a scan with `lsp.enabled` starts it, asks it to
 * initialize, and shuts it down.
 */
export async function probeLspServer(
  serverConfig: LspServerConfig,
  workspaceRoot: string,
  search: CommandSearch = commandSearchOf(env),
): Promise<LspServerProbe> {
  const server = await startServer(serverConfig, workspaceRoot, search)
  if (server instanceof Error) {
    return { answered: false, reason: notStarted(serverConfig, workspaceRoot, search, server) }
  }
  const client = createLspClient(server)
  const input = initializeInputOf(serverConfig, workspaceRoot)
  // A server that dies before answering would otherwise be waited for until the timeout.
  const outcome = await exitBehind(
    await Promise.race<Outcome>([
      client.initialize(input).then((result) => ({ kind: "answer", result })),
      server.exited.then((code) => ({ kind: "exit", code })),
    ]),
    server,
    input.timeoutMs,
  )
  const stranded = await shutDown(client)
  const unanswered = (reason: string): LspServerProbe => ({
    answered: false,
    reason: `${reason}${stderrNote(server)}${stranded === null ? "" : `; it could not be stopped (${stranded}), so it may still be running`}`,
  })
  if (outcome.kind === "exit") {
    const how = outcome.code === null ? "on a signal" : `with code ${outcome.code}`
    return unanswered(`it exited ${how} before it answered initialize`)
  }
  const { result } = outcome
  if (isLspFailure(result)) {
    return unanswered(
      result.kind === "timeout"
        ? `it did not answer initialize within ${input.timeoutMs}ms`
        : `initialize failed (${failureReason(result)})`,
    )
  }
  return { answered: true, serverInfo: serverInfoOf(result), stranded }
}

/**
 * The server's exit, when `outcome` is a write onto the pipe it closed on the way out: Windows can
 * fail that write before it reports the exit, and the exit is what says why.
 */
async function exitBehind(
  outcome: Outcome,
  server: SpawnedServer,
  timeoutMs: number,
): Promise<Outcome> {
  if (outcome.kind === "exit" || !isLspFailure(outcome.result)) return outcome
  if (outcome.result.kind === "timeout" || server.process.stdin?.destroyed !== true) return outcome
  let timer: NodeJS.Timeout | undefined
  const code = await Promise.race([
    server.exited,
    new Promise<"running">((resolvePromise) => {
      timer = setTimeout(() => resolvePromise("running"), timeoutMs)
    }),
  ])
  clearTimeout(timer)
  return code === "running" ? outcome : { kind: "exit", code }
}

function notStarted(
  { command }: LspServerConfig,
  workspaceRoot: string,
  search: CommandSearch,
  error: Error,
): string {
  if (
    !isPath(command) &&
    findCommand(command, serverCommandSearch(workspaceRoot, search)) === null
  ) {
    return "it is neither among the workspace root's installed commands (node_modules/.bin) nor on PATH"
  }
  return `it did not start: ${error.message}`
}

function serverInfoOf(result: InitializeResult): string | null {
  const info: unknown = result.serverInfo
  if (typeof info !== "object" || info === null) return null
  const { name, version } = info as { name?: unknown; version?: unknown }
  if (typeof name !== "string") return null
  return typeof version === "string" ? `${name} ${version}` : name
}

function stderrNote(server: SpawnedServer): string {
  const first = server
    .stderrHead()
    .split(/\r?\n/)
    .find((line) => line.trim() !== "")
  return first === undefined ? "" : `; its stderr began: ${first.trim()}`
}
