import { pathToFileURL } from "node:url"
import type { Logger } from "@aburi/types"
import {
  CallHierarchyIncomingCallsRequest,
  CallHierarchyOutgoingCallsRequest,
  CallHierarchyPrepareRequest,
  type ClientCapabilities,
  CodeLensRefreshRequest,
  CodeLensRequest,
  createMessageConnection,
  type Diagnostic,
  DidChangeWatchedFilesNotification,
  DidSaveTextDocumentNotification,
  ErrorCodes,
  ExitNotification,
  type FileSystemWatcher,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type InitializeResult,
  MessageType,
  type Position,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ResponseError,
  ShowMessageNotification,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  type TextDocumentIdentifier,
  TextDocumentSyncKind,
  WorkDoneProgress,
  WorkDoneProgressCreateRequest,
} from "vscode-languageserver-protocol/node"
import { errorMessage } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import { ChangeBatches, DEFAULT_CHANGE_DELAY_MS } from "../workspace-changes"
import {
  codeLensesIn,
  diagnosticsOf,
  hoverAt,
  incomingCalls,
  outgoingCalls,
  prepareCallHierarchy,
  symbolOfItem,
} from "./answers"
import type { ServedDocument, SourcePosition } from "./document"
import { WorkspacePaths } from "./paths"
import type { WorkspaceScanner } from "./scanner"
import type { WatchedWorkspace } from "./watched"

export interface LanguageServerOptions {
  /** The workspace root, absolute and canonical: the directory every answer's paths are relative to. */
  readonly root: string
  readonly input: NodeJS.ReadableStream
  readonly output: NodeJS.WritableStream
  readonly scanner: WorkspaceScanner
  /** Which of the changes the client reports can change the answers. */
  readonly watched: WatchedWorkspace
  readonly version: string
  readonly logger: Logger
  /** How long a batch of reported changes stays open after its first: one batch is one scan. */
  readonly delayMs?: number
}

interface FileDiagnostics {
  readonly uri: string
  readonly diagnostics: Diagnostic[]
}

/** Speaks LSP on `input` and `output` until the client ends the session, and says how it ended. */
export function serveLanguageServer(options: LanguageServerOptions): Promise<ExitCode> {
  const { scanner, watched, logger } = options
  const paths = new WorkspacePaths(options.root)
  const connection = createMessageConnection(
    new StreamMessageReader(options.input),
    new StreamMessageWriter(options.output),
  )
  let phase: "awaiting initialize" | "serving" | "shut down" = "awaiting initialize"
  let capabilities: ClientCapabilities = {}
  let document: ServedDocument | null = null
  let uncomparedSaid: string | null = null
  let failureSaid: string | null = null
  /** By IR path, what the client was last told of a file, and the URI it was told under. */
  let published: ReadonlyMap<string, FileDiagnostics> = new Map()
  // Set once the session ends: the client hears nothing more.
  let closed = false
  // Shutdown, exit or a closed connection: no scan starts after it.
  const stopped = new AbortController()
  // Exit or a closed connection: the running scan is stopped, and what it ends with reaches no one.
  const abandoned = new AbortController()
  const changes = new ChangeBatches(options.delayMs ?? DEFAULT_CHANGE_DELAY_MS, stopped.signal)
  let running: Promise<void> | null = null
  let firstScanDone: () => void = () => {}
  const firstScan = new Promise<void>((resolve) => {
    firstScanDone = resolve
  })

  // A message the client cannot take changes nothing the server does next.
  const send = (deliver: () => Promise<unknown>): void => {
    if (closed) return
    const lost = (error: unknown): void =>
      logger.debug(`serve: a message to the client was not delivered: ${errorMessage(error)}`)
    try {
      deliver().catch(lost)
    } catch (error) {
      lost(error)
    }
  }

  const say = (type: MessageType, message: string): void => {
    send(() => connection.sendNotification(ShowMessageNotification.type, { type, message }))
  }

  const sendDiagnostics = ({ uri, diagnostics }: FileDiagnostics): void =>
    send(() =>
      connection.sendNotification(PublishDiagnosticsNotification.type, { uri, diagnostics }),
    )

  const publish = (next: ServedDocument): void => {
    const last = published
    published = new Map(
      [...diagnosticsOf(next)].map(([file, diagnostics]) => [
        file,
        { uri: paths.uriOf(file), diagnostics },
      ]),
    )
    for (const [file, { uri }] of last) {
      if (published.get(file)?.uri !== uri) sendDiagnostics({ uri, diagnostics: [] })
    }
    for (const told of published.values()) sendDiagnostics(told)
  }

  /** Heeds the name a client's document gives its file, moving the file's diagnostics to it. */
  const documentNamed = (uri: string): void => {
    paths.adoptDocument(uri)
    const file = paths.fileOf(uri)
    const told = file === null ? undefined : published.get(file)
    if (file === null || told === undefined) return
    const named = { uri: paths.uriOf(file), diagnostics: told.diagnostics }
    if (named.uri === told.uri) return
    published = new Map(published).set(file, named)
    sendDiagnostics({ uri: told.uri, diagnostics: [] })
    sendDiagnostics(named)
  }

  let progressTokens = 0
  // The scan never waits for the client to grant a token: its end is sent once the begin is.
  const progress = (): ((message: string) => void) => {
    if (capabilities.window?.workDoneProgress !== true) return () => {}
    progressTokens += 1
    const token = `aburi-scan-${progressTokens}`
    let granted = false
    let ended: string | null = null
    const sendEnd = (message: string): void =>
      send(() => connection.sendProgress(WorkDoneProgress.type, token, { kind: "end", message }))
    send(async () => {
      await connection.sendRequest(WorkDoneProgressCreateRequest.type, { token })
      granted = true
      send(() =>
        connection.sendProgress(WorkDoneProgress.type, token, {
          kind: "begin",
          title: "Aburi: scanning",
        }),
      )
      if (ended !== null) sendEnd(ended)
    })
    return (message) => {
      if (ended !== null) return
      ended = message
      if (granted) sendEnd(message)
    }
  }

  const scanOnce = async (): Promise<void> => {
    const end = progress()
    try {
      const scanned = await scanner.scan(abandoned.signal)
      const symbols = scanned.document.ir.symbols.length
      document = scanned.document
      failureSaid = null
      publish(scanned.document)
      if (scanned.uncompared !== null && scanned.uncompared !== uncomparedSaid) {
        say(MessageType.Info, `Aburi compares nothing with ${scanner.base}: ${scanned.uncompared}.`)
      }
      uncomparedSaid = scanned.uncompared
      if (capabilities.workspace?.codeLens?.refreshSupport === true) {
        send(() => connection.sendRequest(CodeLensRefreshRequest.type))
      }
      logger.info(`serve: scanned ${symbols} Symbols`)
      end(`${symbols} Symbols`)
    } catch (error) {
      if (abandoned.signal.aborted) return
      const why = errorMessage(error)
      const message =
        document === null
          ? `Aburi's scan failed, and no scan has completed, so it has no answers yet: ${why}`
          : `Aburi's scan failed, so its answers are the last scan's: ${why}`
      logger.error(`serve: ${message}`)
      if (message !== failureSaid) say(MessageType.Error, message)
      failureSaid = message
      end("failed")
    } finally {
      firstScanDone()
    }
  }

  // One scan at a time: the changes reported while one runs are one batch, so one more scan.
  const scanLoop = async (): Promise<void> => {
    await scanOnce()
    for (;;) {
      const batch = await changes.next()
      if (batch === null) return
      const reaches = await watched.changesTheAnswers(batch).catch((error: unknown) => {
        logger.warn(`serve: scanning, since what changed could not be told: ${errorMessage(error)}`)
        return true
      })
      if (stopped.signal.aborted) return
      if (reaches) await scanOnce()
    }
  }

  /** Why the protocol has a request refused before `initialize` and after `shutdown`; null between them. */
  const refusal = (): ResponseError<void> | null => {
    if (phase === "serving") return null
    return phase === "shut down"
      ? new ResponseError(ErrorCodes.InvalidRequest, "the server was asked to shut down")
      : new ResponseError(ErrorCodes.ServerNotInitialized, "the server awaits initialize")
  }

  /** Answers a request from the last scan, once there is one. */
  const answering =
    <P, T>(answer: (served: ServedDocument, params: P) => T) =>
    async (params: P): Promise<T | null | ResponseError<void>> => {
      const refused = refusal()
      if (refused !== null) return refused
      await firstScan
      return document === null ? null : answer(document, params)
    }

  /** Answers a request about a document of the client's; `outside` for one of no workspace file. */
  const answeringOf = <P extends { readonly textDocument: TextDocumentIdentifier }, T>(
    answer: (served: ServedDocument, file: string, params: P) => T,
    outside: T,
  ): ((params: P) => Promise<T | null | ResponseError<void>>) => {
    const answered = answering((served, params: P) => {
      const file = paths.fileOf(params.textDocument.uri)
      return file === null ? outside : answer(served, file, params)
    })
    return (params) => {
      // Before the first scan is waited for, whose diagnostics go under the name given here.
      if (phase === "serving") documentNamed(params.textDocument.uri)
      return answered(params)
    }
  }

  /** Heeds a notification, but before `initialize` and after `shutdown`, when the protocol drops it. */
  const heeding =
    <P>(heed: (params: P) => void) =>
    (params: P): void => {
      if (phase === "serving") heed(params)
    }

  const reported = (uri: string): void => {
    const path = paths.physicalPathOf(uri)
    if (path !== null) changes.add(path)
  }

  connection.onRequest(
    (method) =>
      refusal() ?? new ResponseError(ErrorCodes.MethodNotFound, `${method} is not served`),
  )

  connection.onRequest(
    InitializeRequest.type,
    (params): InitializeResult | ResponseError<never> => {
      if (phase !== "awaiting initialize") {
        return new ResponseError(ErrorCodes.InvalidRequest, "initialize was already sent")
      }
      phase = "serving"
      capabilities = params.capabilities
      paths.adoptClientFolders([
        ...(params.workspaceFolders ?? []).map((folder) => folder.uri),
        // Deprecated in favour of `workspaceFolders`, so a client may leave it out.
        ...(typeof params.rootUri === "string" ? [params.rootUri] : []),
      ])
      return {
        capabilities: {
          textDocumentSync: {
            openClose: false,
            change: TextDocumentSyncKind.None,
            save: { includeText: false },
          },
          hoverProvider: true,
          codeLensProvider: { resolveProvider: false },
          callHierarchyProvider: true,
        },
        serverInfo: { name: "aburi", version: options.version },
      }
    },
  )

  connection.onNotification(
    InitializedNotification.type,
    heeding(() => {
      if (running !== null || stopped.signal.aborted) return
      const watching = capabilities.workspace?.didChangeWatchedFiles
      if (watching?.dynamicRegistration === true) {
        const watchers: FileSystemWatcher[] = [{ globPattern: "**/*" }]
        // The refs of a repository outside the workspace, as a linked worktree's are, move the base.
        if (watching.relativePatternSupport === true) {
          for (const { directory, pattern } of watched.refWatchers) {
            watchers.push({ globPattern: { baseUri: pathToFileURL(directory).href, pattern } })
          }
        }
        send(() =>
          connection
            .sendRequest(RegistrationRequest.type, {
              registrations: [
                {
                  id: "aburi-watched-files",
                  method: DidChangeWatchedFilesNotification.method,
                  registerOptions: { watchers },
                },
              ],
            })
            .catch((error: unknown) =>
              logger.warn(`serve: the client refused to watch files: ${errorMessage(error)}`),
            ),
        )
      }
      running = scanLoop().catch((error: unknown) =>
        logger.error(`serve: the scans stopped: ${errorMessage(error)}`),
      )
    }),
  )

  connection.onNotification(
    DidSaveTextDocumentNotification.type,
    heeding(({ textDocument }) => {
      documentNamed(textDocument.uri)
      reported(textDocument.uri)
    }),
  )
  connection.onNotification(
    DidChangeWatchedFilesNotification.type,
    heeding(({ changes: changed }) => {
      for (const { uri } of changed) reported(uri)
    }),
  )

  connection.onRequest(
    HoverRequest.type,
    answeringOf(
      (served, file, { position }) => hoverAt(served, file, sourcePosition(position)),
      null,
    ),
  )
  connection.onRequest(
    CodeLensRequest.type,
    answeringOf((served, file) => codeLensesIn(served, file), []),
  )
  connection.onRequest(
    CallHierarchyPrepareRequest.type,
    answeringOf(
      (served, file, { position }) =>
        prepareCallHierarchy(paths, served, file, sourcePosition(position)),
      null,
    ),
  )
  connection.onRequest(
    CallHierarchyIncomingCallsRequest.type,
    answering((served, { item }) => {
      const symbol = symbolOfItem(served, item)
      return symbol === null ? null : incomingCalls(paths, served, symbol)
    }),
  )
  connection.onRequest(
    CallHierarchyOutgoingCallsRequest.type,
    answering((served, { item }) => {
      const symbol = symbolOfItem(served, item)
      return symbol === null ? null : outgoingCalls(paths, served, symbol)
    }),
  )

  return new Promise<ExitCode>((resolve) => {
    let ended = false
    const end = async (): Promise<void> => {
      if (ended) return
      ended = true
      closed = true
      stopped.abort()
      abandoned.abort()
      try {
        await running
      } finally {
        try {
          await scanner.close()
        } catch (error) {
          logger.warn(
            `serve: the scans' temporary directory was not removed: ${errorMessage(error)}`,
          )
        }
        changes.dispose()
        connection.dispose()
        // A stdin still read from keeps the process alive after the session.
        options.input.pause()
        // The LSP exit code: 0 after a shutdown request, 1 when the client went without one.
        resolve(phase === "shut down" ? EXIT.SUCCESS : EXIT.RUNTIME)
      }
    }
    connection.onRequest(ShutdownRequest.type, async () => {
      const refused = refusal()
      if (refused !== null) return refused
      phase = "shut down"
      stopped.abort()
      await running
      return undefined
    })
    connection.onNotification(ExitNotification.type, () => void end())
    connection.onClose(() => void end())
    connection.listen()
  })
}

function sourcePosition({ line, character }: Position): SourcePosition {
  return { line: line + 1, column: character + 1 }
}
