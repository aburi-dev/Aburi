import { getEventListeners } from "node:events"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import {
  type FakeLanguageServerBehaviour,
  fakeLanguageServer,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it, vi } from "vitest"
import { scanInThread } from "../src/commands/scan-thread"
import { STUB_PLUGIN, stubPluginRunning, writeStubWorkspace } from "./stub-language"
import { writeFileAt } from "./workspace"

const workspace = useScratchWorkspace("scan-thread")

const ASKED = "asked.log"
const BEATS = "beats.log"

const read = (file: string): Promise<string> =>
  readFile(join(workspace.root, file), "utf8").catch(() => "")

/** Waits until the workspace's language server has read a message of `method`. */
async function asked(method: string): Promise<void> {
  await vi.waitFor(async () => expect(await read(ASKED)).toContain(method), {
    timeout: 20_000,
    interval: 10,
  })
}

/** Whether the workspace's language server still runs, by the file it adds to while it does. */
async function serverRuns(): Promise<boolean> {
  const before = await read(BEATS)
  expect(before).not.toBe("")
  await sleep(400)
  return (await read(BEATS)) !== before
}

/** A scan on a thread, of a workspace whose language server runs until it is ended. */
async function threadedScan({
  behaviour = "answers",
  unanswered = [],
  plugin = STUB_PLUGIN,
  signal,
}: {
  behaviour?: FakeLanguageServerBehaviour
  unanswered?: readonly string[]
  plugin?: string
  signal?: AbortSignal
}): Promise<unknown> {
  const server = fakeLanguageServer(behaviour, {
    log: join(workspace.root, ASKED),
    beats: join(workspace.root, BEATS),
    unanswered,
  })
  const waitsLong = { initializeTimeoutMs: 60_000, requestTimeoutMs: 60_000 }
  await writeStubWorkspace(workspace.root, ["a.stub"], {
    lsp: { enabled: true, servers: { stub: { ...server, ...waitsLong } } },
  })
  await writeFileAt(workspace.root, "lang-stub.mjs", plugin)
  return scanInThread(
    { cwd: workspace.root, concurrency: 1 },
    {
      name: "the workspace",
      log: () => {},
      warn: () => {},
      ...(signal === undefined ? {} : { signal }),
      mainThreadHint: null,
    },
  )
}

describe("scanInThread — the language server of a scan that is stopped", () => {
  const DOCUMENT_SYMBOL = "textDocument/documentSymbol"
  const reason = new Error("the editor went away")

  it("asks a server in the middle of a request to shut down before the thread ends", async () => {
    const stop = new AbortController()
    const scan = threadedScan({ unanswered: [DOCUMENT_SYMBOL], signal: stop.signal })
    const rejected = expect(scan).rejects.toBe(reason)
    await asked(DOCUMENT_SYMBOL)

    stop.abort(reason)

    await rejected
    expect((await read(ASKED)).trimEnd().split("\n").slice(-2)).toEqual(["shutdown", "exit"])
    expect(await serverRuns()).toBe(false)
  })

  it("ends a server that answers nothing and outlives its stdin", async () => {
    const stop = new AbortController()
    const scan = threadedScan({ behaviour: "silent", signal: stop.signal })
    const rejected = expect(scan).rejects.toBe(reason)
    await asked("initialize")

    stop.abort(reason)

    await rejected
    expect(await serverRuns()).toBe(false)
  })

  it("ends the server a thread leaves running when it exits in the middle of the scan", async () => {
    const asksLog = JSON.stringify(join(workspace.root, ASKED))
    const session = new AbortController()
    const scan = threadedScan({
      unanswered: [DOCUMENT_SYMBOL],
      signal: session.signal,
      plugin: stubPluginRunning({
        init: `    const { existsSync, readFileSync } = await import("node:fs")
    const inTheMiddle = () =>
      existsSync(${asksLog}) && readFileSync(${asksLog}, "utf8").includes("${DOCUMENT_SYMBOL}")
    setInterval(() => { if (inTheMiddle()) process.exit(7) }, 10)`,
      }),
    })

    await expect(scan).rejects.toThrow("ended its worker thread with exit code 7")
    expect(await serverRuns()).toBe(false)
    // One left there would wait on the dead thread when the session ends, holding the process open.
    expect(getEventListeners(session.signal, "abort")).toEqual([])
  })
})
