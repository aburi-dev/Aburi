import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { PassThrough } from "node:stream"
import { pathToFileURL } from "node:url"
import {
  commitAll,
  fakeLanguageServer,
  initRepository,
  useScratchWorkspace,
} from "@aburi/test-support"
import { afterEach, describe, expect, it } from "vitest"
import {
  CallHierarchyIncomingCallsRequest,
  type CallHierarchyItem,
  CallHierarchyOutgoingCallsRequest,
  CallHierarchyPrepareRequest,
  type ClientCapabilities,
  CodeLensRequest,
  createProtocolConnection,
  type Diagnostic,
  DidChangeWatchedFilesNotification,
  DidSaveTextDocumentNotification,
  ExitNotification,
  FileChangeType,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type MarkupContent,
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
import { EXIT, type ExitCode, runCli } from "../src"
import { MemStream } from "./run-cli"
import { stubPluginRunning, writeStubRepository } from "./stub-language"
import { writeConfig, writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("serve")

const ORDERS = `export async function loadOrder(id: string): Promise<unknown> {
  const response = await fetch(\`/orders/\${id}\`)
  return response.json()
}

export async function showOrder(id: string): Promise<string> {
  const order = await loadOrder(id)
  return JSON.stringify(order)
}
`

const CANCEL = `
export async function cancelOrder(id: string): Promise<void> {
  await fetch(\`/orders/\${id}\`, { method: "DELETE" })
}
`

/** A client that shows progress and watches files, as an editor does. */
const EDITOR: ClientCapabilities = {
  window: { workDoneProgress: true },
  workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
}

interface Session {
  readonly client: ProtocolConnection
  readonly exited: Promise<ExitCode>
  /** The diagnostics last published for each URI. */
  readonly diagnostics: Map<string, Diagnostic[]>
  readonly messages: ShowMessageParams[]
  readonly registered: string[]
  /** What the process wrote to stderr. */
  readonly stderr: MemStream
  /** How each scan the server reported ended, once `count` of them have. */
  scans(count: number): Promise<readonly string[]>
}

const sessions: Session[] = []

afterEach(async () => {
  for (const session of sessions.splice(0)) {
    void session.client.sendNotification(ExitNotification.type)
    await session.exited
    session.client.dispose()
  }
})

/** `aburi serve` in the workspace, with a client that has initialized it. */
async function serve(
  capabilities: ClientCapabilities = EDITOR,
  options: readonly string[] = [],
  global: readonly string[] = [],
): Promise<Session> {
  const toServer = new PassThrough()
  const toClient = new PassThrough()
  const stderr = new MemStream()
  const exited = runCli({
    argv: [...global, "serve", "--stdio", "--concurrency", "1", ...options],
    cwd: workspace.root,
    stdin: toServer,
    stdout: toClient,
    stderr,
    env: {},
  })
  const client = createProtocolConnection(
    new StreamMessageReader(toClient),
    new StreamMessageWriter(toServer),
  )
  const diagnostics = new Map<string, Diagnostic[]>()
  const messages: ShowMessageParams[] = []
  const registered: string[] = []
  const ended: string[] = []
  let onEnd = (): void => {}
  client.onRequest(WorkDoneProgressCreateRequest.type, ({ token }) => {
    client.onProgress(WorkDoneProgress.type, token, (value) => {
      if (value.kind !== "end") return
      ended.push(value.message ?? "")
      onEnd()
    })
  })
  client.onRequest(RegistrationRequest.type, ({ registrations }) => {
    registered.push(...registrations.map(({ method }) => method))
  })
  client.onNotification(PublishDiagnosticsNotification.type, ({ uri, diagnostics: published }) => {
    diagnostics.set(uri, published)
  })
  client.onNotification(ShowMessageNotification.type, (message) => {
    messages.push(message)
  })
  client.listen()
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: pathToFileURL(workspace.root).href,
    capabilities,
    workspaceFolders: null,
  })
  void client.sendNotification(InitializedNotification.type, {})
  const session: Session = {
    client,
    exited,
    diagnostics,
    messages,
    registered,
    stderr,
    scans: (count) =>
      new Promise((resolve) => {
        onEnd = () => {
          if (ended.length >= count) resolve([...ended])
        }
        onEnd()
      }),
  }
  sessions.push(session)
  return session
}

const ordersUri = (): string => pathToFileURL(join(workspace.root, "src/orders.ts")).href

/** The orders workspace, committed when `committed` says so. */
async function ordersWorkspace({ committed }: { committed: boolean }): Promise<void> {
  if (committed) await initRepository(workspace.root)
  await writeConfig(workspace.root, { languages: ["lang-typescript"], effects: ["effects-fetch"] })
  await writeFileAt(workspace.root, ".gitignore", ".aburi/\n")
  await writeFileAt(workspace.root, "src/orders.ts", ORDERS)
  if (committed) await commitAll(workspace.root)
}

async function hoverText(client: ProtocolConnection, line: number): Promise<string> {
  const hover = await client.sendRequest(HoverRequest.type, {
    textDocument: { uri: ordersUri() },
    position: { line, character: 0 },
  })
  return (hover?.contents as MarkupContent | undefined)?.value ?? ""
}

async function itemAt(client: ProtocolConnection, line: number): Promise<CallHierarchyItem> {
  const [item] =
    (await client.sendRequest(CallHierarchyPrepareRequest.type, {
      textDocument: { uri: ordersUri() },
      position: { line, character: 0 },
    })) ?? []
  if (item === undefined) throw new Error(`no call hierarchy item on line ${line}`)
  return item
}

describe("aburi serve — what it answers an editor", () => {
  it("answers a hover sent before its first scan ends with the explanation of the Symbol", async () => {
    await ordersWorkspace({ committed: true })
    const { client } = await serve()
    const text = await hoverText(client, 1)
    expect(text).toContain("loadOrder")
    expect(text).toContain("network.http")
    expect(text).not.toContain("## Since HEAD")
  })

  it("puts a lens naming the effects over each Symbol that reaches one", async () => {
    await ordersWorkspace({ committed: true })
    const { client, scans } = await serve()
    await scans(1)
    const lenses = await client.sendRequest(CodeLensRequest.type, {
      textDocument: { uri: ordersUri() },
    })
    expect(lenses?.map(({ range, command }) => [range.start.line, command?.title])).toContainEqual([
      0,
      "effects: network.http",
    ])
  })

  it("walks the call graph both ways", async () => {
    await ordersWorkspace({ committed: true })
    const { client, scans } = await serve()
    await scans(1)
    const incoming = await client.sendRequest(CallHierarchyIncomingCallsRequest.type, {
      item: await itemAt(client, 0),
    })
    expect(incoming?.map(({ from, fromRanges }) => [from.name, fromRanges[0]?.start.line])).toEqual(
      [["showOrder", 6]],
    )
    const outgoing = await client.sendRequest(CallHierarchyOutgoingCallsRequest.type, {
      item: await itemAt(client, 6),
    })
    expect(outgoing?.map(({ to }) => [to.name, to.uri])).toEqual([["loadOrder", ordersUri()]])
  })

  it("answers nothing for a file outside the workspace", async () => {
    await ordersWorkspace({ committed: true })
    const { client } = await serve()
    const hover = await client.sendRequest(HoverRequest.type, {
      textDocument: { uri: pathToFileURL(join(workspace.root, "..", "elsewhere.ts")).href },
      position: { line: 0, character: 0 },
    })
    expect(hover).toBeNull()
  })
})

describe("aburi serve — what changed since HEAD", () => {
  it("reports a Symbol added since HEAD on save, and clears it once the file is back", async () => {
    await ordersWorkspace({ committed: true })
    const { client, scans, diagnostics } = await serve()
    await scans(1)
    expect(diagnostics.get(ordersUri()) ?? []).toEqual([])

    await writeFile(join(workspace.root, "src/orders.ts"), ORDERS + CANCEL)
    void client.sendNotification(DidSaveTextDocumentNotification.type, {
      textDocument: { uri: ordersUri() },
    })
    await scans(2)
    expect(diagnostics.get(ordersUri())).toEqual([
      expect.objectContaining({
        range: { start: { line: 10, character: 0 }, end: { line: 11, character: 0 } },
        severity: 3,
        source: "aburi",
        code: "added",
        message: expect.stringMatching(/^cancelOrder: new function with network\.http\n\+ /),
      }),
    ])
    expect(await hoverText(client, 11)).toContain(
      [
        "## Since HEAD",
        "",
        "new function with network.http",
        "",
        "```diff",
        "+ signature  (id: string): Promise<void> async",
        "+ effect     network.http fetch → HTTP DELETE /orders/*  L12 [effects-fetch]",
        "```",
        "",
        "**Slice**: this Symbol alone",
      ].join("\n"),
    )

    await writeFile(join(workspace.root, "src/orders.ts"), ORDERS)
    void client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: ordersUri(), type: FileChangeType.Changed }],
    })
    await scans(3)
    expect(diagnostics.get(ordersUri())).toEqual([])
  })

  it("compares with the revision --base names", async () => {
    await ordersWorkspace({ committed: true })
    await writeFile(join(workspace.root, "src/orders.ts"), ORDERS + CANCEL)
    await commitAll(workspace.root, "add cancelOrder")
    const { client, scans, diagnostics } = await serve(EDITOR, ["--base", "HEAD~1"])
    await scans(1)
    expect(diagnostics.get(ordersUri())).toEqual([
      expect.objectContaining({
        message: expect.stringMatching(/^cancelOrder: new function with network\.http\n/),
      }),
    ])
    expect(await hoverText(client, 11)).toContain("## Since HEAD~1\n")
  })

  it("names a --base that resolves to nothing, and answers anyway", async () => {
    await ordersWorkspace({ committed: true })
    const { client, scans, messages } = await serve(EDITOR, ["--base", "no-such-branch"])
    await scans(1)
    expect(messages).toEqual([
      expect.objectContaining({
        type: MessageType.Info,
        message: expect.stringMatching(
          /^Aburi compares nothing with no-such-branch: Base ref 'no-such-branch' could not be resolved: no such revision/,
        ),
      }),
    ])
    expect(await hoverText(client, 1)).toContain("network.http")
  })

  it.each([
    ["in no repository", false, "the workspace is not in a git repository"],
    ["in a repository without a commit", true, "the workspace has no git commit checked out"],
  ])(
    "says once why a workspace %s has nothing to compare, and answers anyway",
    async (_, repository, why) => {
      if (repository) await initRepository(workspace.root)
      await ordersWorkspace({ committed: false })
      const { client, scans, messages, diagnostics } = await serve()
      await scans(1)
      expect(await hoverText(client, 1)).toContain("network.http")
      void client.sendNotification(DidSaveTextDocumentNotification.type, {
        textDocument: { uri: ordersUri() },
      })
      await scans(2)
      expect(messages).toEqual([
        {
          type: MessageType.Info,
          message: `Aburi compares nothing with HEAD: ${why}.`,
        },
      ])
      expect(diagnostics.size).toBe(0)
    },
  )

  it("keeps the last scan's answers when a scan fails, and says why", async () => {
    await ordersWorkspace({ committed: true })
    const { client, scans, messages } = await serve()
    await scans(1)
    await writeFile(join(workspace.root, "aburi.json"), "{ not json")
    void client.sendNotification(DidSaveTextDocumentNotification.type, {
      textDocument: { uri: pathToFileURL(join(workspace.root, "aburi.json")).href },
    })
    expect((await scans(2))[1]).toBe("failed")
    expect(messages).toEqual([
      expect.objectContaining({
        type: MessageType.Error,
        message: expect.stringMatching(
          /^Aburi's scan failed, so its answers are the last scan's: /,
        ),
      }),
    ])
    expect(await hoverText(client, 1)).toContain("network.http")
  })
})

describe("aburi serve — the session", () => {
  it("keeps answering when a plugin ends the thread a scan runs on", async () => {
    await writeStubRepository(workspace.root, { base: ["a.stub"], head: ["a.stub"] })
    await writeFileAt(
      workspace.root,
      "lang-stub.mjs",
      stubPluginRunning({ parse: '    if (file.path.includes("exit")) process.exit(7)' }),
    )
    const { client, scans, messages } = await serve()
    await scans(1)
    await writeFileAt(workspace.root, "exit.stub", "exit.stub")
    void client.sendNotification(DidSaveTextDocumentNotification.type, {
      textDocument: { uri: pathToFileURL(join(workspace.root, "exit.stub")).href },
    })
    expect((await scans(2))[1]).toBe("failed")
    expect(messages.map(({ message }) => message)).toEqual([
      "Aburi's scan failed, so its answers are the last scan's: The scan ended its worker thread with exit code 7 before it finished; a plugin may have called process.exit().",
    ])
    const hover = await client.sendRequest(HoverRequest.type, {
      textDocument: { uri: pathToFileURL(join(workspace.root, "a.stub")).href },
      position: { line: 0, character: 0 },
    })
    expect(JSON.stringify(hover)).toContain("a_stub")
    await client.sendRequest(ShutdownRequest.type)
  })

  it.each([
    ["at the default level", [], false],
    ["at --log-level info", ["--log-level", "info"], true],
  ])("logs what each scan found %s: %s", async (_, global, logged) => {
    await ordersWorkspace({ committed: true })
    const { scans, stderr } = await serve(EDITOR, [], global)
    await scans(1)
    expect(stderr.text().includes("info: serve: scanned 2 Symbols\n")).toBe(logged)
  })

  it.each([
    ["--lsp", false, true],
    ["--no-lsp", true, false],
  ])(
    "under %s, over an lsp.enabled of %s, asks a language server: %s",
    async (option, enabled, asks) => {
      await ordersWorkspace({ committed: true })
      await writeConfig(workspace.root, {
        languages: ["lang-typescript"],
        lsp: { enabled, servers: { ts: fakeLanguageServer("exits") } },
      })
      const { scans, stderr } = await serve(EDITOR, [option])
      await scans(1)
      expect(stderr.text().includes("LSP disabled mid-run for language(s): ts")).toBe(asks)
    },
  )

  it("asks an editor that can watch files to watch every file", async () => {
    await ordersWorkspace({ committed: true })
    const { scans, registered } = await serve()
    await scans(1)
    expect(registered).toEqual([DidChangeWatchedFilesNotification.method])
  })

  it.each([
    ["after a shutdown request", true, EXIT.SUCCESS],
    ["without one", false, EXIT.RUNTIME],
  ])("exits %s with %i", async (_, shutDown, code) => {
    await ordersWorkspace({ committed: true })
    const { client, exited } = await serve({})
    if (shutDown) await client.sendRequest(ShutdownRequest.type)
    void client.sendNotification(ExitNotification.type)
    expect(await exited).toBe(code)
  })
})
