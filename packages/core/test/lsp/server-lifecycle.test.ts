import { fakeLanguageServer, recordingLogger } from "@aburi/test-support"
import type { Config, Symbol as IRSymbol, LspServerConfig } from "@aburi/types"
import { describe, expect, it, vi } from "vitest"
import { makeLanguageId } from "../../src/id"
import type { LspFailure, LspServerProcess, ServerFactory } from "../../src/lsp"
import { makeSymbol } from "../fixtures/ir"
import {
  enrich,
  makeClassSymbol,
  makeLspConfig,
  makeServerConfig,
  thisFooFile,
  tsServer,
  workspaceUri,
} from "./fixtures/enrichment-ctx"
import {
  DOC_SYMBOL_METHOD,
  docSymbol,
  documentSymbolServer,
  HOVER_METHOD,
  MockLspClient,
  type MockServerFactory,
  mockServerFactory,
} from "./fixtures/mock-server"

describe("a run with no server to talk to", () => {
  it("reads a missing servers block as an empty one, and reports the run that started no server", async () => {
    const run = (lspConfig: Config["lsp"]) =>
      enrich({ ...thisFooFile(), serverFactory: mockServerFactory(), lspConfig })
    const missing = await run({ enabled: true })

    expect(missing).toEqual(await run({ enabled: true, servers: {} }))
    expect(missing.symbols).toEqual(thisFooFile().symbols)
    expect(missing.stats).toMatchObject({ enabled: false, requestsIssued: 0, hintsProduced: 0 })
  })

  it("hands the symbols back untouched when lsp is not enabled", async () => {
    const factory = mockServerFactory()
    const result = await enrich({
      ...thisFooFile(),
      serverFactory: factory,
      lspConfig: { enabled: false },
    })

    expect(result).toEqual({
      symbols: thisFooFile().symbols,
      receiverHints: new Map(),
      implementerHints: new Map(),
      stats: undefined,
      answeredLanguages: [],
      warnings: [],
    })
    expect(factory.clients.size).toBe(0)
  })

  it("starts no server for a language none is configured for", async () => {
    const factory = mockServerFactory()
    const goSymbol = makeSymbol("go:src/a.go#Alpha", { language: makeLanguageId("go") })

    const result = await enrich({
      symbols: [goSymbol],
      fileContents: { "src/a.go": "func Alpha() {}\n" },
      serverFactory: factory,
    })

    expect(factory.clients.size).toBe(0)
    expect(result.symbols).toEqual([goSymbol])
    expect(result.stats?.languagesDisabled).toEqual([])
  })

  it.each<[boolean, string, IRSymbol, Record<string, LspServerConfig>, ServerFactory]>([
    [
      true,
      "a language the symbols carry has a server",
      makeClassSymbol("src/a.ts", "C", 1),
      { ts: makeServerConfig() },
      mockServerFactory(),
    ],
    [
      true,
      "that server cannot be had",
      makeClassSymbol("src/a.ts", "C", 1),
      { ts: makeServerConfig() },
      () => null,
    ],
    [
      false,
      "no language the symbols carry has one",
      makeSymbol("go:src/a.go#f", { language: makeLanguageId("go") }),
      { ts: makeServerConfig() },
      mockServerFactory(),
    ],
    [
      false,
      "no server is configured",
      makeClassSymbol("src/a.ts", "C", 1),
      {},
      mockServerFactory(),
    ],
  ])("reports enabled as %s when %s", async (enabled, _, symbol, servers, serverFactory) => {
    const result = await enrich({
      symbols: [symbol],
      fileContents: { [symbol.source.file]: "" },
      serverFactory,
      lspConfig: makeLspConfig({ servers }),
    })

    expect(result.stats?.enabled).toBe(enabled)
  })
})

describe("a server that cannot be had", () => {
  it.each<[string, Partial<{ serverFactory: ServerFactory; lspConfig: Config["lsp"] }>, string]>([
    ["the factory has none", { serverFactory: () => null }, "none is available"],
    [
      "the factory throws",
      {
        serverFactory: () => {
          throw new Error("spawn exploded")
        },
      },
      "spawn exploded",
    ],
    [
      "the configured command does not exist",
      { lspConfig: tsServer({ command: "aburi-no-such-lsp-server" }) },
      "the ts server (aburi-no-such-lsp-server) is not used, so ts falls back to the untyped tier: it is neither among the workspace root's installed commands (node_modules/.bin) nor on PATH",
    ],
    [
      "the server exits before it answers",
      { lspConfig: tsServer({ ...fakeLanguageServer("exits"), initializeTimeoutMs: 60_000 }) },
      "it exited with code 3 before it answered initialize; its stderr began: fake-language-server: cannot start",
    ],
  ])(
    "disables the language when %s, says why, and leaves its columns null",
    async (_, setup, warning) => {
      const logger = recordingLogger()

      const result = await enrich({
        symbols: [makeClassSymbol("src/a.ts", "C", 1)],
        fileContents: { "src/a.ts": "class C {}" },
        workspaceRoot: process.cwd(),
        logger,
        ...setup,
      })

      expect(result.stats?.languagesDisabled).toEqual(["ts"])
      expect(result.symbols[0]?.source.startColumn).toBeNull()
      expect(logger.warnings).toEqual([expect.stringContaining(warning)])
    },
  )
})

/** A server that answers `answers` requests, then none. */
function losingServer(answers: number): MockServerFactory {
  let asked = 0
  return documentSymbolServer(() => {
    asked += 1
    return asked <= answers ? [] : LOST
  })
}

const LOST: LspFailure = { kind: "error", reason: "server-disconnected", message: "gone" }

describe("the server's lifecycle", () => {
  it("initializes once, opens and closes each file, and shuts the server down once", async () => {
    const factory = documentSymbolServer(() => [])

    await enrich({
      symbols: [makeClassSymbol("src/a.ts", "C", 1), makeClassSymbol("src/b.ts", "D", 1)],
      fileContents: { "src/a.ts": "class C {}", "src/b.ts": "class D {}" },
      serverFactory: factory,
    })

    const client = factory.clients.get("ts")
    const uris = [workspaceUri("src/a.ts"), workspaceUri("src/b.ts")]
    expect(client?.initializeCalled).toBe(true)
    expect(client?.openFiles).toEqual(uris)
    expect(client?.closedFiles).toEqual(uris)
    expect(client?.shutdownCount).toBe(1)
  })

  it("starts the server in the installed checkout, over the workspace it reads", async () => {
    const roots: unknown[] = []
    const client = new MockLspClient()
    const initialize = vi.spyOn(client, "initialize")

    await enrich({
      ...thisFooFile(),
      installedRoot: "/installed",
      serverFactory: (_language, _config, serverRoot) => {
        roots.push(serverRoot)
        return client
      },
    })

    expect(roots).toEqual(["/installed"])
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceRoot: "/workspace" }),
    )
    expect(client.openFiles).toEqual([workspaceUri("src/a.ts")])
  })

  it("starts no server for a language left out, and reports it as disabled without a warning", async () => {
    const factory = mockServerFactory()
    const logger = recordingLogger()

    const result = await enrich({
      ...thisFooFile(),
      serverFactory: factory,
      withoutLanguages: new Set([makeLanguageId("ts")]),
      logger,
    })

    expect(factory.clients.size).toBe(0)
    expect(result.symbols).toEqual(thisFooFile().symbols)
    expect(result.stats?.languagesDisabled).toEqual(["ts"])
    expect(result.warnings).toEqual([])
    expect(logger.warnings).toEqual([])
  })

  it.each<[string, MockServerFactory, string[]]>([
    ["answers", documentSymbolServer(() => []), ["ts"]],
    ["answers one request before it is lost", losingServer(1), ["ts"]],
    ["fails every request", losingServer(0), []],
  ])("names the language answered for where the server %s", async (_, serverFactory, answered) => {
    const result = await enrich({
      symbols: [makeClassSymbol("src/a.ts", "C", 1), makeClassSymbol("src/b.ts", "D", 1)],
      fileContents: { "src/a.ts": "class C {}", "src/b.ts": "class D {}" },
      serverFactory,
    })

    expect(result.answeredLanguages).toEqual(answered)
  })

  it("opens each file of the ts language under the LSP language id its extension names", async () => {
    const opened: Record<string, string> = {
      "src/a.ts": "typescript",
      "src/b.mts": "typescript",
      "src/c.cts": "typescript",
      "src/d.tsx": "typescriptreact",
      "src/e.js": "javascript",
      "src/f.mjs": "javascript",
      "src/g.cjs": "javascript",
      "src/h.jsx": "javascriptreact",
      "src/i.vue": "vue",
      "src/j.svelte": "svelte",
      "src/I.TSX": "typescriptreact",
      "src/a.d": "typescript",
      "src/.tsx": "typescriptreact",
      "src/x.tsx/readme": "typescript",
    }
    const files = Object.keys(opened)
    const factory = mockServerFactory()

    await enrich({
      symbols: files.map((file) => makeClassSymbol(file, "C", 1)),
      fileContents: Object.fromEntries(files.map((file) => [file, "class C {}"])),
      serverFactory: factory,
    })

    const client = factory.clients.get("ts")
    expect(
      Object.fromEntries(
        (client?.openFiles ?? []).map((uri, i) => [uri, client?.openLanguageIds[i]]),
      ),
    ).toEqual(Object.fromEntries(files.map((file) => [workspaceUri(file), opened[file]])))
  })

  it.each([
    ["go", "src/a.go", "go"],
    ["rs", "src/a.rs", "rust"],
    ["py", "src/a.py", "python"],
    ["go", "src/a.ts", "typescript"],
  ])("opens a file of language %s at %s as %s", async (language, file, lspLanguageId) => {
    const factory = mockServerFactory()

    await enrich({
      symbols: [makeSymbol(`${language}:${file}#f`, { language: makeLanguageId(language) })],
      fileContents: { [file]: "" },
      serverFactory: factory,
      lspConfig: makeLspConfig({ servers: { [language]: makeServerConfig() } }),
    })

    expect(factory.clients.get(language)?.openLanguageIds).toEqual([lspLanguageId])
  })

  it("names each language and extension it has to guess an LSP language id for, once", async () => {
    const result = await enrich({
      symbols: [
        makeClassSymbol("src/a.astro", "A", 1),
        makeClassSymbol("src/b.astro", "B", 1),
        makeClassSymbol("src/c.ts", "C", 1),
        makeSymbol("rb:src/d.rb#f", { language: makeLanguageId("rb") }),
      ],
      fileContents: { "src/a.astro": "", "src/b.astro": "", "src/c.ts": "", "src/d.rb": "" },
      serverFactory: mockServerFactory(),
      lspConfig: makeLspConfig({ servers: { ts: makeServerConfig(), rb: makeServerConfig() } }),
    })

    expect(result.warnings).toEqual([
      expect.stringContaining(".rb files of language rb as rb,"),
      expect.stringContaining(".astro files of language ts as typescript,"),
    ])
  })

  it("opens the file by the name on disk, not by the Document's spelling of it", async () => {
    const documentPath = "src/caf\u00e9.ts"
    const onDisk = "src/caf\u0065\u0301.ts"
    const factory = mockServerFactory()

    await enrich({
      symbols: [makeClassSymbol(documentPath, "C", 1)],
      fileContents: { [documentPath]: "class C {}" },
      fsPaths: { [documentPath]: onDisk },
      serverFactory: factory,
    })

    expect(factory.clients.get("ts")?.openFiles).toEqual([workspaceUri(onDisk)])
  })

  it.each<[string, (client: MockLspClient) => void]>([
    [
      "reports a failure",
      (client) =>
        client.installInitializeFailure({
          kind: "error",
          reason: "server-error",
          message: "no capabilities",
        } satisfies LspFailure),
    ],
    ["throws", (client) => client.installInitializeThrow(new Error("no capabilities"))],
  ])(
    "disables the language and still shuts the server down when initialize %s",
    async (_, setup) => {
      const factory = mockServerFactory(setup)
      const logger = recordingLogger()

      const result = await enrich({
        symbols: [makeClassSymbol("src/a.ts", "C", 1)],
        fileContents: { "src/a.ts": "class C {}" },
        serverFactory: factory,
        logger,
      })

      expect(result.stats?.languagesDisabled).toEqual(["ts"])
      expect(factory.clients.get("ts")?.openFiles).toEqual([])
      expect(factory.clients.get("ts")?.shutdownCount).toBe(1)
      expect(logger.warnings).toEqual([expect.stringContaining("no capabilities")])
    },
  )

  it.each<[string, (client: MockLspClient) => void, string]>([
    [
      "fails",
      (client) => client.installShutdownThrow(new Error("pipe already closed")),
      "pipe already closed",
    ],
    ["never answers", (client) => client.installShutdownHang(), "no answer in"],
  ])(
    "warns that a server whose shutdown %s may still be running, and keeps its enrichment",
    async (_, setup, detail) => {
      const logger = recordingLogger()

      const result = await enrich({
        symbols: [makeClassSymbol("src/a.ts", "C", 1)],
        fileContents: { "src/a.ts": "class C {}" },
        serverFactory: mockServerFactory((client) => {
          client.installHandler(DOC_SYMBOL_METHOD, () => [docSymbol("C", 1, 6)])
          setup(client)
        }),
        logger,
      })

      expect(logger.warnings).toHaveLength(1)
      expect(logger.warnings[0]).toContain("may still be running")
      expect(logger.warnings[0]).toContain(detail)
      expect(result.symbols[0]?.source.startColumn).toBe(7)
      expect(result.stats?.languagesDisabled).toEqual([])
    },
  )
})

describe("a scan aborted while its servers run", () => {
  const reason = new Error("the other scan failed")

  it("opens no further file, shuts the server down, and rejects with the signal's reason", async () => {
    const stop = new AbortController()
    const factory = documentSymbolServer(() => {
      stop.abort(reason)
      return []
    })
    const logger = recordingLogger()

    const enriched = enrich({
      symbols: [makeClassSymbol("src/a.ts", "C", 1), makeClassSymbol("src/b.ts", "D", 1)],
      fileContents: { "src/a.ts": "class C {}", "src/b.ts": "class D {}" },
      serverFactory: factory,
      logger,
      signal: stop.signal,
    })

    await expect(enriched).rejects.toBe(reason)
    const client = factory.clients.get("ts")
    expect(client?.openFiles).toEqual([workspaceUri("src/a.ts")])
    expect(client?.shutdownCount).toBe(1)
    expect(logger.warnings).toEqual([])
  })

  it.each([DOC_SYMBOL_METHOD, HOVER_METHOD])(
    "waits no longer for a %s that is never answered",
    async (method) => {
      const stop = new AbortController()
      const factory = mockServerFactory((client) =>
        client.installHandler(method, () => {
          stop.abort(reason)
          return new Promise(() => {})
        }),
      )

      const enriched = enrich({ ...thisFooFile(), serverFactory: factory, signal: stop.signal })

      await expect(enriched).rejects.toBe(reason)
      expect(factory.clients.get("ts")?.shutdownCount).toBe(1)
    },
  )

  it("ends a server that is still to answer initialize, and tells of its process's start and end", async () => {
    const stop = new AbortController()
    const processes: LspServerProcess[] = []

    const enriched = enrich({
      ...thisFooFile(),
      workspaceRoot: process.cwd(),
      lspConfig: tsServer({ ...fakeLanguageServer("silent"), initializeTimeoutMs: 600_000 }),
      onServerProcess: (told) => {
        processes.push(told)
        stop.abort(reason)
      },
      signal: stop.signal,
    })

    await expect(enriched).rejects.toBe(reason)
    const pid = processes[0]?.pid
    expect(processes).toEqual([
      { pid, running: true },
      { pid, running: false },
    ])
  })

  it("starts no server for the next language", async () => {
    const stop = new AbortController()
    const factory = mockServerFactory((client) =>
      client.installHandler(DOC_SYMBOL_METHOD, () => {
        stop.abort(reason)
        return []
      }),
    )

    const enriched = enrich({
      symbols: [
        makeSymbol("go:src/a.go#f", { language: makeLanguageId("go") }),
        makeClassSymbol("src/b.ts", "C", 1),
      ],
      fileContents: { "src/a.go": "", "src/b.ts": "class C {}" },
      serverFactory: factory,
      lspConfig: makeLspConfig({ servers: { go: makeServerConfig(), ts: makeServerConfig() } }),
      signal: stop.signal,
    })

    await expect(enriched).rejects.toBe(reason)
    expect([...factory.clients.keys()]).toEqual(["go"])
  })
})

describe("lsp.servers keys checked against the loaded language plugins", () => {
  async function warningsFor(
    servers: string[] | undefined,
    languageIds: readonly string[] | null,
    enabled = true,
  ): Promise<readonly string[]> {
    const result = await enrich({
      symbols: [],
      fileContents: {},
      serverFactory: mockServerFactory(),
      lspConfig:
        servers === undefined
          ? { enabled }
          : {
              enabled,
              servers: Object.fromEntries(servers.map((key) => [key, makeServerConfig()])),
            },
      languageIds: languageIds === null ? null : languageIds.map(makeLanguageId),
    })
    return result.warnings
  }

  it("warns about each key no loaded plugin has, once and in key order", async () => {
    expect(await warningsFor(["typescript", "ts", "python"], ["ts"])).toEqual([
      "lsp.servers.python matches no loaded language plugin (loaded: ts); its server is never started.",
      "lsp.servers.typescript matches no loaded language plugin (loaded: ts); its server is never started.",
    ])
  })

  it.each<[string, string[] | undefined, string]>([
    ["only unknown keys", ["typescript", "python"], "(configured: python, typescript; loaded: ts)"],
    ["an empty servers object", [], "(configured: none; loaded: ts)"],
    ["no servers object", undefined, "(configured: none; loaded: ts)"],
  ])(
    "warns once, naming every key and every loaded id, when no key matches: %s",
    async (_, servers, named) => {
      expect(await warningsFor(servers, ["ts"])).toEqual([expect.stringContaining(named)])
    },
  )

  it.each<[string, readonly string[], string]>([
    ["the run loaded no plugin", [], "loaded: none"],
    ["the run loaded one id twice", ["ts", "go", "ts"], "loaded: go, ts"],
  ])("names the loaded ids when %s", async (_, languageIds, named) => {
    expect(await warningsFor(["x"], languageIds)).toEqual([expect.stringContaining(named)])
  })

  it.each<[string, string[], string[] | null, boolean]>([
    ["every key is loaded", ["ts"], ["ts"], true],
    ["the caller does not say what is loaded", ["typescript"], null, true],
    ["lsp is not enabled", ["typescript"], ["ts"], false],
  ])("warns about nothing when %s", async (_, servers, languageIds, enabled) => {
    expect(await warningsFor(servers, languageIds, enabled)).toEqual([])
  })

  it("starts the server of the key that matches and none for the one that does not", async () => {
    const factory = mockServerFactory()

    await enrich({
      symbols: [makeClassSymbol("src/a.ts", "C", 1)],
      fileContents: { "src/a.ts": "class C {}" },
      serverFactory: factory,
      lspConfig: makeLspConfig({
        servers: { ts: makeServerConfig(), typescript: makeServerConfig() },
      }),
      languageIds: [makeLanguageId("ts")],
    })

    expect([...factory.clients.keys()]).toEqual(["ts"])
  })
})
