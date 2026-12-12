import { spawn } from "node:child_process"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { gitTestEnv, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  createProtocolConnection,
  type Diagnostic,
  ExitNotification,
  InitializedNotification,
  InitializeRequest,
  PublishDiagnosticsNotification,
  ShutdownRequest,
  StreamMessageReader,
  StreamMessageWriter,
  WorkDoneProgress,
  WorkDoneProgressCreateRequest,
} from "vscode-languageserver-protocol/node"
import { stubPluginRunning, writeStubRepository } from "../stub-language"
import { writeFileAt } from "../workspace"
import { CLI_BIN, removeWorktreeTempDirs, useBuiltBin } from "./bin"

const workspace = useScratchWorkspace("serve-stdout")

useBuiltBin()

/** The stub language, printing to stdout each time it parses a file, on any thread. */
const CHATTY_PLUGIN = stubPluginRunning({ parse: '    console.log("parsing " + file.path)' })

describe("aburi serve — stdout carries the protocol alone", () => {
  it("sends to stderr what a plugin prints on the threads the scans extract on", async () => {
    await writeStubRepository(workspace.root, { base: ["a.stub"], head: ["a.stub", "b.stub"] })
    await writeFileAt(workspace.root, "lang-stub.mjs", CHATTY_PLUGIN)
    const server = spawn(process.execPath, [CLI_BIN, "serve", "--concurrency", "2"], {
      cwd: workspace.root,
      env: gitTestEnv(workspace.root),
      stdio: ["pipe", "pipe", "pipe"],
    })
    let stderr = ""
    server.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk
    })
    const exited = new Promise<number | null>((resolve) => server.on("close", resolve))
    const client = createProtocolConnection(
      new StreamMessageReader(server.stdout),
      new StreamMessageWriter(server.stdin),
    )
    const unreadable: unknown[] = []
    client.onError((error) => unreadable.push(error))
    const diagnostics = new Map<string, Diagnostic[]>()
    client.onNotification(
      PublishDiagnosticsNotification.type,
      ({ uri, diagnostics: published }) => {
        diagnostics.set(uri, published)
      },
    )
    const scanned = new Promise<void>((resolve) => {
      client.onRequest(WorkDoneProgressCreateRequest.type, ({ token }) => {
        client.onProgress(WorkDoneProgress.type, token, (value) => {
          if (value.kind === "end") resolve()
        })
      })
    })
    client.listen()
    try {
      await client.sendRequest(InitializeRequest.type, {
        processId: null,
        rootUri: pathToFileURL(workspace.root).href,
        capabilities: { window: { workDoneProgress: true } },
        workspaceFolders: null,
      })
      void client.sendNotification(InitializedNotification.type, {})
      await scanned
      await client.sendRequest(ShutdownRequest.type)
      void client.sendNotification(ExitNotification.type)
      expect(await exited).toBe(0)
    } finally {
      client.dispose()
      server.kill()
      await removeWorktreeTempDirs(workspace.root)
    }
    expect(unreadable).toEqual([])
    expect(diagnostics.get(pathToFileURL(join(workspace.root, "b.stub")).href)).toEqual([
      expect.objectContaining({ code: "added" }),
    ])
    expect(stderr).toContain("parsing a.stub")
    expect(stderr).toContain("parsing b.stub")
  })
})
