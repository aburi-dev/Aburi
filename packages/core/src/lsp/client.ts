import { pathToFileURL } from "node:url"
import {
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  ErrorCodes,
  ExitNotification,
  InitializedNotification,
  InitializeRequest,
  type InitializeResult,
  ResponseError,
  ShutdownRequest,
} from "vscode-languageserver-protocol"
import { UnreadableMessage } from "./message-decoder"
import type { SpawnedServer } from "./transport"

export interface LspClient {
  initialize(input: InitializeInput): Promise<InitializeResult | LspFailure>
  didOpen(
    uri: string,
    languageId: string,
    text: string,
    timeoutMs: number,
  ): Promise<LspFailure | null>
  didClose(uri: string, timeoutMs: number): Promise<LspFailure | null>
  request<T>(method: string, params: unknown, timeoutMs: number): Promise<T | LspFailure>
  shutdown(): Promise<void>
  /** The first of what the server wrote to stderr, where the client can tell. */
  stderrHead?(): string
}

export interface InitializeInput {
  workspaceRoot: string
  initializationOptions: unknown
  capabilities: object
  timeoutMs: number
}

export type LspFailure = LspTimeout | LspError
export interface LspTimeout {
  kind: "timeout"
}
export interface LspError {
  kind: "error"
  reason: "server-error" | "server-disconnected" | "parse-error"
  message: string
}

export const LSP_TIMEOUT: LspTimeout = Object.freeze({ kind: "timeout" })

export const SHUTDOWN_GRACE_MS = 1000

export function isLspFailure(value: unknown): value is LspFailure {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    ((value as { kind: unknown }).kind === "timeout" ||
      (value as { kind: unknown }).kind === "error")
  )
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function requestError(error: unknown): LspError {
  const unparsed = error instanceof ResponseError && error.code === ErrorCodes.ParseError
  return unparsed ? parseError(error.message) : serverError(error)
}

function serverError(error: unknown): LspError {
  return { kind: "error", reason: "server-error", message: errorMessage(error) }
}

/** An answer that is not what the request asks for, or is no JSON at all. */
export function parseError(message: string): LspError {
  return { kind: "error", reason: "parse-error", message }
}

export function failureReason(failure: LspFailure): string {
  if (failure.kind === "timeout") return "timeout"
  return `${failure.reason}: ${failure.message}`
}

/** A failure of a server that is gone; `message` says how it went, with the server as "it". */
export type LostServer = LspError & { readonly reason: "server-disconnected" }

export function isLostServer(failure: LspFailure): failure is LostServer {
  return failure.kind === "error" && failure.reason === "server-disconnected"
}

function lostServer(message: string): LostServer {
  return { kind: "error", reason: "server-disconnected", message }
}

export function createLspClient(server: SpawnedServer): LspClient {
  const connection = server.connection
  let listening = false
  let lost: LostServer | null = null

  // vscode-jsonrpc drops a message it cannot read, and which request it answered is unknown; a stream
  // that breaks answers none of them. Every request still waiting fails rather than wait out its timeout.
  const waiting = new Set<(failure: LspError) => void>()
  connection.onError(([error, unwritten]) => {
    if (unwritten !== undefined) return
    const unreadable = error instanceof UnreadableMessage ? error : null
    if (unreadable?.mayAnswer === false) return
    const failure = unreadable === null ? serverError(error) : parseError(error.message)
    for (const fail of waiting) fail(failure)
  })
  const request = async <T>(send: () => Promise<T>, timeoutMs: number): Promise<T | LspFailure> => {
    let fail: (failure: LspError) => void = () => {}
    const unreadable = new Promise<LspError>((resolvePromise) => {
      fail = resolvePromise
    })
    waiting.add(fail)
    try {
      return await raceTimeout(Promise.race([send(), unreadable]), timeoutMs)
    } catch (error) {
      return requestError(error)
    } finally {
      waiting.delete(fail)
    }
  }

  // vscode-jsonrpc leaves a request pending when the stream closes, which would hold the process
  // open for the request's timeout after the server is gone.
  const exited = server.exited.then((code) => {
    const failure = lostServer(
      code === null ? "it exited on a signal" : `it exited with code ${code}`,
    )
    lost = failure
    for (const fail of waiting) fail(failure)
    try {
      connection.dispose()
    } catch {}
    return failure
  })

  // Windows can fail a write onto the pipe a server closed on its way out before it reports the
  // exit, and the exit is what says why.
  const exitBehind = async (failure: LspFailure, timeoutMs: number): Promise<LspFailure> => {
    if (failure.kind === "timeout" || isLostServer(failure)) return failure
    if (server.process.stdin?.destroyed !== true) return failure
    const exit = await raceTimeout(exited, timeoutMs)
    return exit.kind === "timeout" ? failure : exit
  }

  return {
    stderrHead: () => server.stderrHead(),

    async initialize(input) {
      if (lost !== null) return lost
      const params = {
        processId: process.pid,
        rootUri: pathToFileURL(input.workspaceRoot).toString(),
        capabilities: input.capabilities,
        initializationOptions: input.initializationOptions,
        workspaceFolders: [
          { uri: pathToFileURL(input.workspaceRoot).toString(), name: "workspace" },
        ],
      }
      if (!listening) {
        connection.listen()
        listening = true
      }
      const result = await request(
        () => connection.sendRequest(InitializeRequest.type, params),
        input.timeoutMs,
      )
      if (isLspFailure(result)) return await exitBehind(result, input.timeoutMs)
      const ack = await sendNotificationBounded(
        () => connection.sendNotification(InitializedNotification.type, {}),
        input.timeoutMs,
      )
      if (isLspFailure(ack)) return await exitBehind(ack, input.timeoutMs)
      return result
    },

    async didOpen(uri, languageId, text, timeoutMs) {
      if (lost !== null) return lost
      return await sendNotificationBounded(
        () =>
          connection.sendNotification(DidOpenTextDocumentNotification.type, {
            textDocument: { uri, languageId, version: 1, text },
          }),
        timeoutMs,
      )
    },

    async didClose(uri, timeoutMs) {
      if (lost !== null) return lost
      return await sendNotificationBounded(
        () =>
          connection.sendNotification(DidCloseTextDocumentNotification.type, {
            textDocument: { uri },
          }),
        timeoutMs,
      )
    },

    async request<T>(method: string, params: unknown, timeoutMs: number): Promise<T | LspFailure> {
      if (lost !== null) return lost
      return await request(() => connection.sendRequest<T>(method, params), timeoutMs)
    },

    async shutdown() {
      if (lost !== null) return
      // Each step's failure is dropped: the kill is what ends the process, and a throw from here
      // would replace whatever error the caller is already unwinding with.
      await request(
        () => connection.sendRequest(ShutdownRequest.type, undefined),
        SHUTDOWN_GRACE_MS,
      )
      await sendNotificationBounded(
        () => connection.sendNotification(ExitNotification.type),
        SHUTDOWN_GRACE_MS,
      )
      await server.killAfter(SHUTDOWN_GRACE_MS)
      try {
        connection.dispose()
      } catch {}
      lost ??= lostServer("it was shut down")
    },
  }
}

async function sendNotificationBounded(
  send: () => Promise<void>,
  timeoutMs: number,
): Promise<LspFailure | null> {
  try {
    const outcome = await raceTimeout(send(), timeoutMs)
    return isLspFailure(outcome) ? outcome : null
  } catch (error) {
    return serverError(error)
  }
}

async function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T | LspTimeout> {
  return await new Promise<T | LspTimeout>((resolvePromise, rejectPromise) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolvePromise(LSP_TIMEOUT)
    }, ms)
    promise.then(
      (value) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolvePromise(value)
      },
      (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        rejectPromise(error)
      },
    )
  })
}
