import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  FAKE_LANGUAGE_SERVER_SOURCE,
  type FakeLanguageServerBehaviour,
  fakeLanguageServer,
  useScratchWorkspace,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { commandSearchOf, type LspServerProbe, probeLspServer } from "../../src/lsp"

const workspace = useScratchWorkspace("lsp-probe")

async function probe(behaviour: FakeLanguageServerBehaviour): Promise<LspServerProbe> {
  await workspace.writeSource("fake-language-server.mjs", FAKE_LANGUAGE_SERVER_SOURCE)
  const server = fakeLanguageServer(join(workspace.root, "fake-language-server.mjs"), behaviour)
  return probeLspServer({ ...server, initializeTimeoutMs: 300 }, workspace.root)
}

describe("probeLspServer", () => {
  it("names the serverInfo of a server that answers initialize, and leaves none running", async () => {
    expect(await probe("answers")).toEqual({
      answered: true,
      serverInfo: "fake-language-server 1.0.0",
      stranded: null,
    })
  })

  it.each<[string, FakeLanguageServerBehaviour, string]>([
    [
      "answers initialize with an error",
      "refuses",
      "initialize failed (server-error: no workspace)",
    ],
    ["never answers", "silent", "it did not answer initialize within 300ms"],
    [
      "exits before it answers, with what it wrote to stderr",
      "exits",
      "it exited with code 3 before it answered initialize; its stderr began: fake-language-server: cannot start",
    ],
  ])("says why of a server that %s", async (_, behaviour, reason) => {
    expect(await probe(behaviour)).toEqual({ answered: false, reason })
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
