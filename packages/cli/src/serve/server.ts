import {
  CallHierarchyIncomingCallsRequest,
  CallHierarchyOutgoingCallsRequest,
  CallHierarchyPrepareRequest,
  type ClientCapabilities,
  CodeLensRefreshRequest,
  CodeLensRequest,
  createProtocolConnection,
  DidChangeWatchedFilesNotification,
  DidSaveTextDocumentNotification,
  ExitNotification,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type InitializeResult,
  MessageType,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ShowMessageNotification,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  TextDocumentSyncKind,
  WorkDoneProgress,
  WorkDoneProgressCreateRequest,
} from "vscode-languageserver-protocol/node"
import { errorMessage } from "../errors"
import { EXIT, type ExitCode } from "../exit-codes"
import type { LogWrite } from "../logger"
import {
  codeLensesIn,
  diagnosticsOf,
  hoverAt,
  incomingCalls,
  outgoingCalls,
  prepareCallHierarchy,
  symbolOfItem,
} from "./answers"
import type { ServedDocument } from "./document"
import { WorkspacePaths } from "./paths"
import type { WorkspaceScanner } from "./scanner"
import { changesTheAnswers } from "./watched"

export interface LanguageServerOptions {
  /** The workspace root, absolute: the directory every answer's paths are relative to. */
  readonly root: string
  readonly input: NodeJS.ReadableStream
  readonly output: NodeJS.WritableStream
  readonly scanner: WorkspaceScanner
  /** Directories, absolute, whose changes the scan neither reads nor is changed by. */
  readonly unwatched: () => readonly string[]
  readonly version: string
  readonly log: LogWrite
}

/** Speaks LSP on `input` and `output` until the client ends the session, and says how it ended. */
export function serveLanguageServer(options: LanguageServerOptions): Promise<ExitCode> {
  const { scanner, log } = options
  const paths = new WorkspacePaths(options.root)
  const connection = createProtocolConnection(
    new StreamMessageReader(options.input),
    new StreamMessageWriter(options.output),
  )
  let capabilities: ClientCapabilities = {}
  let document: ServedDocument | null = null
  let shutDown = false
  let uncomparedSaid: string | null = null
  const withDiagnostics = new Set<string>()

  let scans = 0
  let running: Promise<void> | null = null
  let again = false
  let firstScanDone: () => void = () => {}
  const firstScan = new Promise<void>((resolve) => {
    firstScanDone = resolve
  })

  const say = (type: MessageType, message: string): void => {
    void connection.sendNotification(ShowMessageNotification.type, { type, message })
  }

  const publish = (next: ServedDocument): void => {
    const byFile = diagnosticsOf(next)
    for (const file of withDiagnostics) {
      if (!byFile.has(file)) {
        void connection.sendNotification(PublishDiagnosticsNotification.type, {
          uri: paths.uriOf(file),
          diagnostics: [],
        })
      }
    }
    withDiagnostics.clear()
    for (const [file, diagnostics] of byFile) {
      withDiagnostics.add(file)
      void connection.sendNotification(PublishDiagnosticsNotification.type, {
        uri: paths.uriOf(file),
        diagnostics,
      })
    }
  }

  const progress = async (): Promise<(message: string) => void> => {
    if (capabilities.window?.workDoneProgress !== true) return () => {}
    scans += 1
    const token = `aburi-scan-${scans}`
    try {
      await connection.sendRequest(WorkDoneProgressCreateRequest.type, { token })
    } catch {
      // A client that refuses the token shows no progress for this scan; the scan still runs.
      return () => {}
    }
    void connection.sendProgress(WorkDoneProgress.type, token, {
      kind: "begin",
      title: "Aburi: scanning",
    })
    return (message) => {
      void connection.sendProgress(WorkDoneProgress.type, token, { kind: "end", message })
    }
  }

  const scanOnce = async (): Promise<void> => {
    const end = await progress()
    try {
      const scanned = await scanner.scan()
      document = scanned.document
      publish(scanned.document)
      if (scanned.uncompared !== null && scanned.uncompared !== uncomparedSaid) {
        say(MessageType.Info, `Aburi compares nothing with ${scanner.base}: ${scanned.uncompared}.`)
      }
      uncomparedSaid = scanned.uncompared
      if (capabilities.workspace?.codeLens?.refreshSupport === true) {
        void connection.sendRequest(CodeLensRefreshRequest.type).catch(() => undefined)
      }
      log(`serve: scanned ${scanned.document.ir.symbols.length} Symbols`, "info")
      end(`${scanned.document.ir.symbols.length} Symbols`)
    } catch (error) {
      const message = `Aburi's scan failed, so its answers are the last scan's: ${errorMessage(error)}`
      log(`serve: ${message}`, "error")
      say(MessageType.Error, message)
      end("failed")
    } finally {
      firstScanDone()
    }
  }

  // One scan at a time: a trigger while one runs asks for exactly one more after it.
  const rescan = (): void => {
    if (shutDown) return
    if (running !== null) {
      again = true
      return
    }
    running = (async () => {
      do {
        again = false
        await scanOnce()
      } while (again && !shutDown)
      running = null
    })()
  }

  const answering = async <T>(answer: (served: ServedDocument) => T): Promise<T | null> => {
    await firstScan
    return document === null ? null : answer(document)
  }

  connection.onRequest(InitializeRequest.type, (params): InitializeResult => {
    capabilities = params.capabilities
    paths.adoptClientFolders([
      ...(params.workspaceFolders ?? []).map((folder) => folder.uri),
      ...(params.rootUri === null ? [] : [params.rootUri]),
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
  })

  connection.onNotification(InitializedNotification.type, () => {
    if (capabilities.workspace?.didChangeWatchedFiles?.dynamicRegistration === true) {
      void connection
        .sendRequest(RegistrationRequest.type, {
          registrations: [
            {
              id: "aburi-watched-files",
              method: DidChangeWatchedFilesNotification.method,
              registerOptions: { watchers: [{ globPattern: "**/*" }] },
            },
          ],
        })
        .catch((error: unknown) =>
          log(`serve: the client refused to watch files: ${errorMessage(error)}`, "warn"),
        )
    }
    rescan()
  })

  connection.onNotification(DidSaveTextDocumentNotification.type, () => rescan())
  connection.onNotification(DidChangeWatchedFilesNotification.type, ({ changes }) => {
    const unwatched = options.unwatched()
    if (changes.some(({ uri }) => changesTheAnswers(paths, unwatched, uri))) rescan()
  })

  connection.onRequest(HoverRequest.type, ({ textDocument, position }) =>
    answering((served) => {
      const file = paths.fileOf(textDocument.uri)
      return file === null ? null : hoverAt(served, file, position.line + 1)
    }),
  )
  connection.onRequest(CodeLensRequest.type, ({ textDocument }) =>
    answering((served) => {
      const file = paths.fileOf(textDocument.uri)
      return file === null ? [] : codeLensesIn(served, file)
    }),
  )
  connection.onRequest(CallHierarchyPrepareRequest.type, ({ textDocument, position }) =>
    answering((served) => {
      const file = paths.fileOf(textDocument.uri)
      return file === null ? null : prepareCallHierarchy(paths, served, file, position.line + 1)
    }),
  )
  connection.onRequest(CallHierarchyIncomingCallsRequest.type, ({ item }) =>
    answering((served) => {
      const symbol = symbolOfItem(served, item)
      return symbol === null ? null : incomingCalls(paths, served, symbol)
    }),
  )
  connection.onRequest(CallHierarchyOutgoingCallsRequest.type, ({ item }) =>
    answering((served) => {
      const symbol = symbolOfItem(served, item)
      return symbol === null ? null : outgoingCalls(paths, served, symbol)
    }),
  )

  return new Promise<ExitCode>((resolve) => {
    let shutDownRequested = false
    let ended = false
    const end = async (): Promise<void> => {
      if (ended) return
      ended = true
      shutDown = true
      await running
      await scanner.close()
      connection.dispose()
      // A stdin still read from keeps the process alive after the session.
      options.input.pause()
      // The LSP exit code: 0 after a shutdown request, 1 when the client went without one.
      resolve(shutDownRequested ? EXIT.SUCCESS : EXIT.RUNTIME)
    }
    connection.onRequest(ShutdownRequest.type, async () => {
      shutDownRequested = true
      shutDown = true
      await running
      return undefined
    })
    connection.onNotification(ExitNotification.type, () => void end())
    connection.onClose(() => void end())
    connection.listen()
  })
}
