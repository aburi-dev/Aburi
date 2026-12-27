import { mkdir, realpath, rename } from "node:fs/promises"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { pathToFileURL } from "node:url"
import {
  added,
  commitAll,
  initRepository,
  makeDiff,
  makeIR,
  recordingLogger,
  symbolAt,
  useScratchWorkspace,
} from "@aburi/test-support"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type ClientCapabilities,
  CodeLensRequest,
  createProtocolConnection,
  DidChangeWatchedFilesNotification,
  DidSaveTextDocumentNotification,
  ErrorCodes,
  ExitNotification,
  FileChangeType,
  type FileSystemWatcher,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type InitializeResult,
  MessageType,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  ShowMessageNotification,
  type ShowMessageParams,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  WorkDoneProgress,
  WorkDoneProgressCreateRequest,
} from "vscode-languageserver-protocol/node"
import { EXIT, type ExitCode } from "../src"
import { defaultGitRunner } from "../src/git/runner"
import { ServedDocument } from "../src/serve/document"
import type { ServedScan, WorkspaceScanner } from "../src/serve/scanner"
import { serveLanguageServer } from "../src/serve/server"
import { type WatchedWorkspace, watchedWorkspace } from "../src/serve/watched"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("serve-session")

const DELAY_MS = 10

/** A scan the server started, which the test ends. */
interface PendingScan {
  readonly signal: AbortSignal | undefined
  resolve(scan: ServedScan): void
  reject(error: unknown): void
}

/** A scanner whose scans end when the test says, and reject once their signal aborts unless told not to. */
class FakeScanner implements WorkspaceScanner {
  readonly base = "HEAD"
  readonly started: PendingScan[] = []
  closed = 0
  #waiting: (() => void)[] = []

  constructor(private readonly heedsAbort = true) {}

  scan(signal?: AbortSignal): Promise<ServedScan> {
    return new Promise((resolve, reject) => {
      if (this.heedsAbort) signal?.addEventListener("abort", () => reject(signal.reason))
      this.started.push({ signal, resolve, reject })
      for (const wake of this.#waiting.splice(0)) wake()
    })
  }

  async close(): Promise<void> {
    this.closed += 1
  }

  /** The `count`th scan, once the server has started it. */
  async nth(count: number): Promise<PendingScan> {
    while (this.started.length < count) {
      await new Promise<void>((wake) => this.#waiting.push(wake))
    }
    const scan = this.started[count - 1]
    if (scan === undefined) throw new Error(`no scan ${count}`)
    return scan
  }
}

const SOURCE = symbolAt("src/a.ts", "a", 1)

function scanned(uncompared: string | null = null): ServedScan {
  return { document: new ServedDocument(makeIR({ symbols: [SOURCE] }), null), uncompared }
}

interface Session {
  readonly client: ProtocolConnection
  readonly scanner: FakeScanner
  readonly exited: Promise<ExitCode>
  readonly initialized: InitializeResult
  readonly messages: ShowMessageParams[]
  readonly watchers: FileSystemWatcher[]
  /** What the server logged as errors. */
  readonly errors: readonly string[]
  /** Closes the connection from the client's side, as an editor that quits does. */
  hangUp(): void
  /** Answers once every message the server sent before it has reached the client. */
  settled(): Promise<unknown>
}

const sessions: Pick<Session, "client" | "scanner" | "exited" | "hangUp">[] = []

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    session.hangUp()
    for (const scan of session.scanner.started) scan.resolve(scanned())
    await session.exited
    session.client.dispose()
  }
})

/** A repository at the scratch workspace's root, holding `src/a.ts`, with `dist/` ignored. */
async function repository(): Promise<string> {
  await initRepository(workspace.root)
  await writeFileAt(workspace.root, "src/a.ts", "export const a = 1\n")
  await writeFileAt(workspace.root, ".gitignore", "dist/\n")
  await commitAll(workspace.root)
  return realpath(workspace.root)
}

interface ConnectionOptions {
  readonly scanner?: FakeScanner
  readonly watched?: WatchedWorkspace
  readonly root?: string
  /** How the client answers a request for a progress token; never, when `false`. */
  readonly grantsProgress?: boolean
}

/** A client connected to a server it has sent nothing yet. */
async function connected(
  options: ConnectionOptions = {},
): Promise<Omit<Session, "initialized"> & { readonly root: string }> {
  const root = options.root ?? (await realpath(workspace.root))
  const scanner = options.scanner ?? new FakeScanner()
  const toServer = new PassThrough()
  const toClient = new PassThrough()
  const logged = recordingLogger()
  const exited = serveLanguageServer({
    root,
    input: toServer,
    output: toClient,
    scanner,
    watched:
      options.watched ??
      (await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner })),
    version: "1.2.3",
    logger: logged,
    delayMs: DELAY_MS,
  })
  const client = createProtocolConnection(
    new StreamMessageReader(toClient),
    new StreamMessageWriter(toServer),
  )
  const messages: ShowMessageParams[] = []
  const watchers: FileSystemWatcher[] = []
  client.onRequest(WorkDoneProgressCreateRequest.type, () =>
    options.grantsProgress === false ? new Promise<void>(() => {}) : undefined,
  )
  client.onRequest(RegistrationRequest.type, ({ registrations }) => {
    for (const { registerOptions } of registrations) {
      watchers.push(...((registerOptions as { watchers: FileSystemWatcher[] }).watchers ?? []))
    }
  })
  client.onNotification(ShowMessageNotification.type, (message) => {
    messages.push(message)
  })
  client.listen()
  const opened = {
    root,
    client,
    scanner,
    exited,
    messages,
    watchers,
    errors: logged.errors,
    hangUp: (): void => {
      // The client says nothing more once the editor has gone.
      client.dispose()
      if (!toServer.writableEnded) toServer.end()
    },
    settled: () => hovered(client, root),
  }
  sessions.push(opened)
  return opened
}

function hovered(client: ProtocolConnection, root: string): Promise<unknown> {
  return client.sendRequest(HoverRequest.type, {
    textDocument: { uri: pathToFileURL(join(root, "src/a.ts")).href },
    position: { line: 0, character: 0 },
  })
}

/** Resolves once the server has read every message sent before: it refuses this one as it reads it. */
async function serverRead(client: ProtocolConnection): Promise<void> {
  await expect(client.sendRequest("aburi/unserved")).rejects.toThrow()
}

function initialize(
  client: ProtocolConnection,
  root: string,
  params: Record<string, unknown> = {},
): Promise<InitializeResult> {
  return client.sendRequest(InitializeRequest.method, {
    processId: null,
    rootUri: pathToFileURL(root).href,
    workspaceFolders: null,
    capabilities: {},
    ...params,
  })
}

async function session(
  options: ConnectionOptions & {
    readonly capabilities?: ClientCapabilities
    /** Parameters of `initialize` beyond the capabilities; `rootUri` the workspace's when left out. */
    readonly initialize?: Record<string, unknown>
  } = {},
): Promise<Session> {
  const opened = await connected(options)
  const { client, root } = opened
  const initialized = await initialize(client, root, {
    capabilities: options.capabilities ?? {},
    ...options.initialize,
  })
  await client.sendNotification(InitializedNotification.type, {})
  return { ...opened, initialized }
}

function saved(client: ProtocolConnection, root: string, file: string): void {
  void client.sendNotification(DidSaveTextDocumentNotification.type, {
    textDocument: { uri: pathToFileURL(join(root, file)).href },
  })
}

describe("serveLanguageServer — the session", () => {
  it("answers initialize with what it serves and who it is", async () => {
    const { initialized } = await session()
    expect(initialized).toEqual({
      capabilities: {
        textDocumentSync: { openClose: false, change: 0, save: { includeText: false } },
        hoverProvider: true,
        codeLensProvider: { resolveProvider: false },
        callHierarchyProvider: true,
      },
      serverInfo: { name: "aburi", version: "1.2.3" },
    })
  })

  it("starts from a client that leaves rootUri out", async () => {
    const { initialized, scanner } = await session({ initialize: { rootUri: undefined } })
    expect(initialized.serverInfo?.name).toBe("aburi")
    await scanner.nth(1)
  })

  it("scans once more however many saves arrive during a scan", async () => {
    const root = await repository()
    const { client, scanner, settled } = await session({ root })
    const first = await scanner.nth(1)
    for (let save = 0; save < 5; save++) saved(client, root, "src/a.ts")
    await new Promise((done) => setTimeout(done, DELAY_MS * 5))
    first.resolve(scanned())
    ;(await scanner.nth(2)).resolve(scanned())
    await new Promise((done) => setTimeout(done, DELAY_MS * 5))
    await settled()
    expect(scanner.started).toHaveLength(2)
  })

  it("reads a save and a watched-file change of one file as one change", async () => {
    const root = await repository()
    const { client, scanner, settled } = await session({ root })
    ;(await scanner.nth(1)).resolve(scanned())
    await settled()
    saved(client, root, "src/a.ts")
    void client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: pathToFileURL(join(root, "src/a.ts")).href, type: FileChangeType.Changed }],
    })
    ;(await scanner.nth(2)).resolve(scanned())
    await new Promise((done) => setTimeout(done, DELAY_MS * 5))
    await settled()
    expect(scanner.started).toHaveLength(2)
  })

  it("scans for a change to a file the scan reads, and not for one the repository ignores", async () => {
    const root = await repository()
    const real = await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner })
    const asked: boolean[] = []
    const watched: WatchedWorkspace = {
      refWatchers: real.refWatchers,
      changesTheAnswers: async (paths) => {
        const answer = await real.changesTheAnswers(paths)
        asked.push(answer)
        return answer
      },
    }
    const { client, scanner } = await session({ root, watched })
    ;(await scanner.nth(1)).resolve(scanned())
    const changed = (file: string) =>
      client.sendNotification(DidChangeWatchedFilesNotification.type, {
        changes: [{ uri: pathToFileURL(join(root, file)).href, type: FileChangeType.Created }],
      })
    void changed("dist/out.js")
    await vi.waitFor(() => expect(asked).toEqual([false]))
    expect(scanner.started).toHaveLength(1)
    void changed("src/b.ts")
    await scanner.nth(2)
    expect(asked).toEqual([false, true])
  })

  it("asks a client that can watch files to watch every file, and the refs a pattern outside the workspace reaches", async () => {
    await repository()
    const app = join(workspace.root, "app")
    await mkdir(app)
    const root = await realpath(app)
    const watched = await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner })
    const { watchers, settled, scanner } = await session({
      root,
      watched,
      capabilities: {
        workspace: {
          didChangeWatchedFiles: { dynamicRegistration: true, relativePatternSupport: true },
        },
      },
    })
    ;(await scanner.nth(1)).resolve(scanned())
    await settled()
    expect(watchers).toEqual([
      { globPattern: "**/*" },
      {
        globPattern: {
          baseUri: pathToFileURL(join(root, "..", ".git")).href,
          pattern: "{HEAD,packed-refs,refs/**}",
        },
      },
    ])
  })

  it("asks a client without relative patterns to watch every file alone", async () => {
    await repository()
    const app = join(workspace.root, "app")
    await mkdir(app)
    const root = await realpath(app)
    const watched = await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner })
    const { watchers, settled, scanner } = await session({
      root,
      watched,
      capabilities: { workspace: { didChangeWatchedFiles: { dynamicRegistration: true } } },
    })
    ;(await scanner.nth(1)).resolve(scanned())
    await settled()
    expect(watchers).toEqual([{ globPattern: "**/*" }])
  })
})

describe("serveLanguageServer — messages out of turn", () => {
  const AWAITS_INITIALIZE = { code: ErrorCodes.ServerNotInitialized }
  const REFUSED = { code: ErrorCodes.InvalidRequest }

  it("refuses requests and drops notifications before initialize, then serves as if none had come", async () => {
    const { client, root, scanner } = await connected({ root: await repository() })
    await expect(hovered(client, root)).rejects.toMatchObject(AWAITS_INITIALIZE)
    await expect(client.sendRequest(ShutdownRequest.type)).rejects.toMatchObject(AWAITS_INITIALIZE)
    await expect(client.sendRequest("aburi/unknown")).rejects.toMatchObject(AWAITS_INITIALIZE)
    void client.sendNotification(InitializedNotification.type, {})
    saved(client, root, "src/a.ts")

    expect((await initialize(client, root)).serverInfo?.name).toBe("aburi")
    expect(scanner.started).toHaveLength(0)
    void client.sendNotification(InitializedNotification.type, {})
    ;(await scanner.nth(1)).resolve(scanned())
    expect(await hovered(client, root)).not.toBeNull()
  })

  it("refuses a second initialize, and starts no more scans for a second initialized", async () => {
    const { client, scanner, settled } = await session()
    ;(await scanner.nth(1)).resolve(scanned())
    await expect(initialize(client, workspace.root)).rejects.toMatchObject(REFUSED)
    void client.sendNotification(InitializedNotification.type, {})
    expect(await settled()).not.toBeNull()
    expect(scanner.started).toHaveLength(1)
  })

  it("refuses requests after shutdown, a second shutdown and an initialize among them", async () => {
    const { client, root, scanner, exited } = await connected()
    await initialize(client, root)
    void client.sendNotification(InitializedNotification.type, {})
    ;(await scanner.nth(1)).resolve(scanned())
    await client.sendRequest(ShutdownRequest.type)

    await expect(hovered(client, root)).rejects.toMatchObject(REFUSED)
    await expect(initialize(client, root)).rejects.toMatchObject(REFUSED)
    await expect(client.sendRequest(ShutdownRequest.type)).rejects.toMatchObject(REFUSED)
    void client.sendNotification(ExitNotification.type)
    expect(await exited).toBe(EXIT.SUCCESS)
  })

  it("answers a request it does not serve with the protocol's error for it", async () => {
    const { client } = await session()
    await expect(client.sendRequest("aburi/unknown")).rejects.toMatchObject({
      code: ErrorCodes.MethodNotFound,
    })
  })

  it("exits before initialize when asked to", async () => {
    const { client, exited } = await connected()
    void client.sendNotification(ExitNotification.type)
    expect(await exited).toBe(EXIT.RUNTIME)
  })
})

describe("serveLanguageServer — diagnostics", () => {
  const composed = "src/caf\u00e9.ts"
  const decomposed = composed.normalize("NFD")
  const symbol = symbolAt(composed, "brew", 1)
  const brewed = (): ServedScan => ({
    document: new ServedDocument(
      makeIR({ symbols: [symbol] }),
      makeDiff({ symbols: [added(symbol)] }),
    ),
    uncompared: null,
  })

  /** A session over a repository that holds `files`, and each URI it publishes with its count. */
  async function publishing(...files: string[]) {
    const root = await repository()
    for (const file of files) await writeFileAt(root, file, "")
    const { client, scanner, settled } = await session({ root })
    const published: [string, number][] = []
    client.onNotification(PublishDiagnosticsNotification.type, ({ uri, diagnostics }) => {
      published.push([uri, diagnostics.length])
    })
    const under = (file: string): string => pathToFileURL(join(root, file)).href
    const lenses = (file: string): Promise<unknown> =>
      client.sendRequest(CodeLensRequest.type, { textDocument: { uri: under(file) } })
    return { root, client, scanner, settled, published, under, lenses }
  }

  it("publishes them under the name a request during the first scan gives the file", async () => {
    const { client, scanner, published, under, lenses } = await publishing(composed, decomposed)
    const first = await scanner.nth(1)
    const answered = lenses(decomposed)
    await serverRead(client)
    first.resolve(brewed())

    await answered
    expect(published).toEqual([[under(decomposed), 1]])
  })

  it("moves them to the name the client's document gives the file after a scan", async () => {
    const { scanner, published, under, lenses } = await publishing(composed, decomposed)
    ;(await scanner.nth(1)).resolve(brewed())
    await vi.waitFor(() => expect(published).toEqual([[under(composed), 1]]))

    await lenses(decomposed)
    await lenses(decomposed)

    expect(published.slice(1)).toEqual([
      [under(composed), 0],
      [under(decomposed), 1],
    ])
  })

  it("publishes them under the file's name on disk, and clears them under a name it no longer has", async () => {
    const { root, client, scanner, published, under } = await publishing(decomposed)

    ;(await scanner.nth(1)).resolve(brewed())
    await vi.waitFor(() => expect(published).toEqual([[under(decomposed), 1]]))
    await rename(join(root, decomposed), join(root, composed))
    saved(client, root, "src/a.ts")
    ;(await scanner.nth(2)).resolve(brewed())

    await vi.waitFor(() =>
      expect(published.slice(1)).toEqual([
        [under(decomposed), 0],
        [under(composed), 1],
      ]),
    )
  })
})

describe("serveLanguageServer — a scan that fails", () => {
  it("says that a first scan failed without claiming answers, and answers nothing", async () => {
    const { scanner, messages, settled } = await session()
    ;(await scanner.nth(1)).reject(new Error("the config is broken"))
    expect(await settled()).toBeNull()
    expect(messages).toEqual([
      {
        type: MessageType.Error,
        message:
          "Aburi's scan failed, and no scan has completed, so it has no answers yet: the config is broken",
      },
    ])
  })

  it("says a failure again only when what it says changes, and recovers on the next scan", async () => {
    const root = await repository()
    const { client, scanner, messages, settled } = await session({ root })
    const broken = new Error("the config is broken")
    ;(await scanner.nth(1)).reject(broken)
    saved(client, root, "src/a.ts")
    ;(await scanner.nth(2)).reject(broken)
    saved(client, root, "src/a.ts")
    ;(await scanner.nth(3)).resolve(scanned())
    expect(JSON.stringify(await settled())).toContain("`a`")
    saved(client, root, "src/a.ts")
    ;(await scanner.nth(4)).reject(broken)
    await vi.waitFor(() => expect(messages).toHaveLength(2))
    expect(messages.map(({ message }) => message)).toEqual([
      "Aburi's scan failed, and no scan has completed, so it has no answers yet: the config is broken",
      "Aburi's scan failed, so its answers are the last scan's: the config is broken",
    ])
  })
})

describe("serveLanguageServer — how the session ends", () => {
  it("ends when an idle client closes the connection, and removes what the scans wrote", async () => {
    const { scanner, exited, hangUp } = await session()
    ;(await scanner.nth(1)).resolve(scanned())
    hangUp()
    expect(await exited).toBe(EXIT.RUNTIME)
    expect(scanner.closed).toBe(1)
  })

  it("stops the scan running when the client closes the connection, and says nothing of it", async () => {
    const { scanner, exited, hangUp, errors } = await session()
    const running = await scanner.nth(1)
    hangUp()
    expect(await exited).toBe(EXIT.RUNTIME)
    expect(running.signal?.aborted).toBe(true)
    expect(scanner.closed).toBe(1)
    expect(errors).toEqual([])
  })

  it("ends cleanly when a scan that ignores the stop completes after the connection closed", async () => {
    const { scanner, exited, hangUp } = await session({
      scanner: new FakeScanner(false),
      capabilities: { window: { workDoneProgress: true } },
    })
    const running = await scanner.nth(1)
    hangUp()
    await new Promise((done) => setTimeout(done, DELAY_MS))
    running.resolve(scanned())
    expect(await exited).toBe(EXIT.RUNTIME)
    expect(scanner.closed).toBe(1)
  })

  it("scans without waiting for a client that never grants a progress token, and ends all the same", async () => {
    const { scanner, exited, hangUp, settled } = await session({
      capabilities: { window: { workDoneProgress: true } },
      grantsProgress: false,
    })
    ;(await scanner.nth(1)).resolve(scanned())
    expect(JSON.stringify(await settled())).toContain("`a`")
    hangUp()
    expect(await exited).toBe(EXIT.RUNTIME)
  })

  it("ends the progress of a scan whose token the client grants after the scan ended", async () => {
    const scanner = new FakeScanner()
    const toServer = new PassThrough()
    const toClient = new PassThrough()
    const root = await realpath(workspace.root)
    const exited = serveLanguageServer({
      root,
      input: toServer,
      output: toClient,
      scanner,
      watched: await watchedWorkspace({ cwd: root, root, shape: {}, git: defaultGitRunner }),
      version: "1.2.3",
      logger: recordingLogger(),
      delayMs: DELAY_MS,
    })
    const client = createProtocolConnection(
      new StreamMessageReader(toClient),
      new StreamMessageWriter(toServer),
    )
    const kinds: string[] = []
    let grant: () => void = () => {}
    client.onRequest(WorkDoneProgressCreateRequest.type, ({ token }) => {
      client.onProgress(WorkDoneProgress.type, token, (value) => {
        kinds.push(value.kind)
      })
      return new Promise<void>((answer) => {
        grant = answer
      })
    })
    client.listen()
    await client.sendRequest(InitializeRequest.method, {
      processId: null,
      rootUri: pathToFileURL(root).href,
      capabilities: { window: { workDoneProgress: true } },
    })
    await client.sendNotification(InitializedNotification.type, {})
    ;(await scanner.nth(1)).resolve(scanned())
    await new Promise((done) => setTimeout(done, DELAY_MS))
    grant()
    await vi.waitFor(() => expect(kinds).toEqual(["begin", "end"]))
    void client.sendNotification(ExitNotification.type)
    expect(await exited).toBe(EXIT.RUNTIME)
    client.dispose()
  })

  it("answers shutdown once the running scan ends, and scans no more", async () => {
    const root = await repository()
    const { client, scanner, exited } = await session({ root })
    const running = await scanner.nth(1)
    let shutDown = false
    const shutdown = client.sendRequest(ShutdownRequest.type).then(() => {
      shutDown = true
    })
    saved(client, root, "src/a.ts")
    await new Promise((done) => setTimeout(done, DELAY_MS * 5))
    expect(shutDown).toBe(false)
    running.resolve(scanned())
    await shutdown
    void client.sendNotification(ExitNotification.type)
    expect(await exited).toBe(EXIT.SUCCESS)
    expect(scanner.started).toHaveLength(1)
  })
})
