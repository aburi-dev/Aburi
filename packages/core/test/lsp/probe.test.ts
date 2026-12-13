import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  FAKE_LANGUAGE_SERVER_SOURCE,
  type FakeLanguageServerBehaviour,
  fakeLanguageServer,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  commandSearchOf,
  createLspClient,
  type LspServerProbe,
  probeLspServer,
  spawnStdioServer,
} from "../../src/lsp"

const workspace = useScratchWorkspace("lsp-probe")

// Starting Node on a loaded machine can outlast a short timeout, so only a server that never
// answers is given one.
const ANSWERED_WITHIN_MS = 10_000
const SILENT_TIMEOUT_MS = 300

async function fakeServer(
  behaviour: FakeLanguageServerBehaviour,
): Promise<{ command: string; args: string[] }> {
  await workspace.writeSource("fake-language-server.mjs", FAKE_LANGUAGE_SERVER_SOURCE)
  return fakeLanguageServer(join(workspace.root, "fake-language-server.mjs"), behaviour)
}

async function probe(
  behaviour: FakeLanguageServerBehaviour,
  initializeTimeoutMs = ANSWERED_WITHIN_MS,
): Promise<LspServerProbe> {
  return probeLspServer({ ...(await fakeServer(behaviour)), initializeTimeoutMs }, workspace.root)
}

describe("probeLspServer", () => {
  it("names the serverInfo of a server that answers initialize, and leaves none running", async () => {
    expect(await probe("answers")).toEqual({
      answered: true,
      serverInfo: "fake-language-server 1.0.0",
      stranded: null,
    })
  })

  it.each<[string, FakeLanguageServerBehaviour, number, string]>([
    [
      "answers initialize with an error",
      "refuses",
      ANSWERED_WITHIN_MS,
      "initialize failed (server-error: no workspace)",
    ],
    [
      "never answers",
      "silent",
      SILENT_TIMEOUT_MS,
      `it did not answer initialize within ${SILENT_TIMEOUT_MS}ms`,
    ],
    [
      "exits before it reads a message, with what it wrote to stderr",
      "exits",
      ANSWERED_WITHIN_MS,
      "it exited with code 3 before it answered initialize; its stderr began: fake-language-server: cannot start",
    ],
    [
      "exits once it has read initialize, with what it wrote to stderr",
      "crashes",
      ANSWERED_WITHIN_MS,
      "it exited with code 4 before it answered initialize; its stderr began: fake-language-server: crashed",
    ],
  ])("says why of a server that %s", async (_, behaviour, timeoutMs, reason) => {
    expect(await probe(behaviour, timeoutMs)).toEqual({ answered: false, reason })
  })

  it("says a server exited when it closed its stdin first and initialize could not be written to it", async () => {
    // More than a pipe holds, so the write is still pending when the server stops reading.
    const initializationOptions = { padding: "x".repeat(4 * 1024 * 1024) }

    const probed = await probeLspServer(
      {
        ...(await fakeServer("hangs-up")),
        initializeTimeoutMs: ANSWERED_WITHIN_MS,
        initializationOptions,
      },
      workspace.root,
    )

    expect(probed).toEqual({
      answered: false,
      reason:
        "it exited with code 5 before it answered initialize; its stderr began: fake-language-server: hung up",
    })
  })

  it("settles the initialize request of a server that exits while it is pending, long before its timeout", async () => {
    const { command, args } = await fakeServer("crashes")
    const client = createLspClient(spawnStdioServer(command, args, workspace.root))
    const started = performance.now()

    const answer = await client.initialize({
      workspaceRoot: workspace.root,
      initializationOptions: {},
      capabilities: {},
      timeoutMs: 600_000,
    })

    expect(answer).toMatchObject({ kind: "error", reason: "server-error" })
    expect(performance.now() - started).toBeLessThan(ANSWERED_WITHIN_MS)
  })

  it.each<[string, string, string | RegExp]>([
    [
      "a bare command found nowhere it is looked for",
      "aburi-no-such-lsp-server",
      "it is neither among the workspace root's installed commands (node_modules/.bin) nor on PATH",
    ],
    [
      "a path that names no file",
      join(tmpdir(), "aburi-no-such-lsp-server"),
      /^it did not start: .*ENOENT/,
    ],
  ])("says why of %s", async (_, command, reason) => {
    const outcome = await probeLspServer({ command }, tmpdir(), commandSearchOf({}))

    expect(outcome).toEqual({
      answered: false,
      reason: typeof reason === "string" ? reason : expect.stringMatching(reason),
    })
  })
})
