import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Worker } from "node:worker_threads"
import type { ExtractionJob, FileExtraction, ParsePool } from "@aburi/core"
import { recordingLogger, relativePath, useScratchWorkspace } from "@aburi/test-support"
import { afterEach, describe, expect, it, vi } from "vitest"
import { loadPinnedConfig, pinConfig } from "../src/config-load"
import { errorMessage } from "../src/errors"
import { createParsePool, describeWorkerError, sendExtraction } from "../src/parse-pool"
import {
  STUB_PLUGIN,
  stubPluginRunning,
  workerEndingPlugin,
  writeStubWorkspace,
} from "./stub-language"
import { writeFileAt } from "./workspace"

/** What the pool's threads do beyond what a real one would, as each case sets it. */
const threads = vi.hoisted(() => ({
  started: [] as Worker[],
  attempts: 0,
  /** The attempt, counted from 1, whose `new Worker` throws as it does when no thread can start. */
  refusedAt: undefined as number | undefined,
  /** A message the main thread receives as one it cannot read. */
  unreadable: undefined as ((message: unknown) => boolean) | undefined,
  /** Whether the worker script is missing, as from a bundle that inlined the package. */
  scriptless: false,
}))

vi.mock("node:worker_threads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:worker_threads")>()
  class RecordedWorker extends actual.Worker {
    constructor(...args: ConstructorParameters<typeof actual.Worker>) {
      threads.attempts++
      if (threads.attempts === threads.refusedAt) {
        throw Object.assign(new Error("thread limit reached"), { code: "ERR_WORKER_INIT_FAILED" })
      }
      super(...args)
      threads.started.push(this)
    }

    override emit(event: string | symbol, ...args: unknown[]): boolean {
      if (event === "message" && threads.unreadable?.(args[0]) === true) {
        return super.emit("messageerror", new Error("Unable to deserialize cloned data."))
      }
      return super.emit(event, ...args)
    }
  }
  return { ...actual, Worker: RecordedWorker }
})

vi.mock("node:module", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:module")>()
  return {
    ...actual,
    createRequire: (from: string | URL) =>
      new Proxy(actual.createRequire(from), {
        get: (require, key) =>
          key === "resolve"
            ? (id: string, options?: { paths?: string[] }) => {
                if (threads.scriptless && id === "#parse-worker") {
                  throw Object.assign(new Error(`Cannot find module '${id}'`), {
                    code: "MODULE_NOT_FOUND",
                  })
                }
                return require.resolve(id, options)
              }
            : Reflect.get(require, key),
      }),
  }
})

const workspace = useScratchWorkspace("parse-pool")
const pools: ParsePool[] = []

afterEach(async () => {
  await Promise.all(pools.splice(0).map((pool) => pool.close()))
  threads.started = []
  threads.attempts = 0
  threads.refusedAt = undefined
  threads.unreadable = undefined
  threads.scriptless = false
})

/** A pool of `size` parser workers over a stub workspace holding `files`, extracted by `plugin`. */
async function poolOver(
  files: readonly string[],
  plugin: string,
  size: number,
): Promise<ParsePool> {
  await writeStubWorkspace(workspace.root, files)
  await writeFileAt(workspace.root, "lang-stub.mjs", plugin)
  const { config } = await loadPinnedConfig(await pinConfig(workspace.root, undefined))
  const job: ExtractionJob = {
    workspaceRoot: workspace.root,
    files: files.map((file) => ({ path: relativePath(file), fsPath: file, size: file.length })),
    config,
    components: [],
    workspacePackages: [],
    packages: [],
  }
  const pool = createParsePool(job, {
    size,
    setup: { config, workspaceRoot: workspace.root, pluginRefRoot: workspace.root },
    logger: recordingLogger(),
  })
  pools.push(pool)
  return pool
}

interface Answer {
  /** The file's outcome, or `refused` for a file the pool rejected. */
  kind: string
  /** What a withdrawn file was withdrawn with, or what the pool rejected one with. */
  said?: string
}

/** What the pool answers for each of `files`, or for the files numbered `fileIds`. */
async function answersOf(
  pool: ParsePool,
  files: readonly string[],
  fileIds = files.map((_, fileId) => fileId),
): Promise<Answer[]> {
  const answers = await Promise.allSettled(fileIds.map((fileId) => pool.extract(fileId)))
  return answers.map((answer): Answer => {
    if (answer.status === "rejected") return { kind: "refused", said: errorMessage(answer.reason) }
    const { outcome } = answer.value
    return outcome.kind === "crashed"
      ? { kind: "crashed", said: outcome.detail }
      : { kind: outcome.kind }
  })
}

const pause = new Int32Array(new SharedArrayBuffer(4))

/** Keeps this thread busy, as a scan folding answers is, until `done`, and a little past it. */
function holdThreadUntil(done: () => boolean): void {
  const deadline = Date.now() + 30_000
  while (!done()) {
    if (Date.now() > deadline) throw new Error("gave up holding the thread")
    Atomics.wait(pause, 0, 0, 10)
  }
  // Long enough for the worker to send what it threw.
  Atomics.wait(pause, 0, 0, 100)
}

const NOT_STARTED =
  "A parser worker could not be started: thread limit reached\n" +
  "Run with --concurrency 1 to extract every file on the main thread."

describe("a parser worker that throws outside the scan's own handling", () => {
  it.each<[string, string[], string[]]>([
    ["the file it answered for first", ["a-ok.stub", "b-crash.stub"], ["ran", "crashed"]],
    [
      "its first file, as it had loaded the scan's plugins",
      ["a-crash.stub", "b-ok.stub"],
      ["crashed", "ran"],
    ],
  ])(
    "withdraws the file it threw under, not %s, however its error is delivered",
    async (_case, files, kinds) => {
      const thrown = join(workspace.root, "thrown")
      // A threadpool job a worker cannot cancel holds its teardown open, so its error waits for this
      // thread together with the answers sent before it, and without the `exit` that follows them.
      const pool = await poolOver(
        files,
        workerEndingPlugin(`      const { pbkdf2 } = await import("node:crypto")
      const { writeFileSync } = await import("node:fs")
      pbkdf2("aburi", "salt", 2_000_000, 64, "sha512", () => {})
      setImmediate(() => {
        writeFileSync(${JSON.stringify(thrown)}, "")
        throw new Error("escaped the scan")
      })
      await new Promise(() => {})`),
        1,
      )
      const answers = answersOf(pool, files)
      holdThreadUntil(() => existsSync(thrown))

      expect((await answers).map((answer) => answer.kind)).toEqual(kinds)
    },
  )
})

describe("a parser worker that cannot be started", () => {
  it.each<[string, readonly string[], string, number, Answer[]]>([
    [
      "as the pool starts",
      ["a-ok.stub", "b-ok.stub"],
      STUB_PLUGIN,
      2,
      [
        { kind: "refused", said: NOT_STARTED },
        { kind: "refused", said: NOT_STARTED },
      ],
    ],
    [
      "in place of one that ended",
      ["a-crash.stub", "b-ok.stub"],
      workerEndingPlugin("      process.exit(7)"),
      1,
      [
        { kind: "crashed", said: expect.stringContaining("ended with exit code 7") },
        { kind: "refused", said: NOT_STARTED },
      ],
    ],
  ])(
    "stops the pool %s, and ends the workers it started",
    async (_case, files, plugin, size, answers) => {
      threads.refusedAt = 2
      const pool = await poolOver(files, plugin, size)

      expect(await answersOf(pool, files)).toEqual(answers)
      // A worker still starting reads the request to end only once it listens for messages.
      await vi.waitFor(
        () => {
          expect(threads.started.map((worker) => worker.threadId)).toEqual([-1])
        },
        { timeout: 10_000 },
      )
    },
  )
})

describe("a parser worker whose answer cannot be read", () => {
  it("withdraws that file, and extracts the rest on a new worker", async () => {
    const files = ["a-ok.stub", "b-ok.stub", "c-ok.stub"]
    threads.unreadable = (message) =>
      (message as { extraction?: { fileId?: number } }).extraction?.fileId === 1
    const pool = await poolOver(files, STUB_PLUGIN, 1)

    expect(await answersOf(pool, files)).toEqual([
      { kind: "ran" },
      {
        kind: "crashed",
        said:
          "the parser worker extracting it sent an answer that could not be read: Unable to " +
          "deserialize cloned data. Run with --concurrency 1 to extract every file on the main thread.",
      },
      { kind: "ran" },
    ])
    expect(threads.started).toHaveLength(2)
  })
})

describe("the plugins of a parser worker", () => {
  /** Code that appends `what`, a JavaScript expression, to the journal under the thread's id. */
  const noting = (journal: string, what: string): string =>
    `    const { appendFileSync } = await import("node:fs")
    const { threadId } = await import("node:worker_threads")
    appendFileSync(${JSON.stringify(journal)}, threadId + " " + ${what} + "\\n")`

  it.each<[string, ((message: unknown) => boolean) | undefined, number]>([
    ["started with the pool", undefined, 2],
    [
      "retired for an answer that could not be read, and the one in its place",
      (message) => (message as { extraction?: { fileId?: number } }).extraction?.fileId === 1,
      1,
    ],
  ])(
    "are initialized before its first file and cleaned up as the pool closes, on each worker %s",
    async (_case, unreadable, size) => {
      threads.unreadable = unreadable
      const journal = join(workspace.root, "journal")
      const files = ["a-ok.stub", "b-ok.stub", "c-ok.stub", "d-ok.stub"]
      const plugin = stubPluginRunning({
        init: noting(journal, '"init"'),
        cleanup: noting(journal, '"cleanup"'),
        parse: noting(journal, "file.path"),
      })
      const pool = await poolOver(files, plugin, size)
      await answersOf(pool, files)
      await pool.close()

      const entries = (await readFile(journal, "utf8"))
        .trimEnd()
        .split("\n")
        .map((line) => line.split(" ") as [string, string])
      const byWorker = new Map<string, string[]>()
      for (const [thread, what] of entries)
        byWorker.set(thread, [...(byWorker.get(thread) ?? []), what])

      expect([...byWorker.values()].map((said) => [said[0], said.at(-1)])).toEqual([
        ["init", "cleanup"],
        ["init", "cleanup"],
      ])
      expect(new Set(entries.map(([, what]) => what))).toEqual(
        new Set(["init", "cleanup", ...files]),
      )
    },
  )
})

describe("a parse pool without its worker script", () => {
  it("refuses to start, naming --concurrency 1", async () => {
    threads.scriptless = true

    await expect(poolOver(["a-ok.stub"], STUB_PLUGIN, 2)).rejects.toThrow(
      /^The worker script that extracts files on parser workers cannot be found from .+\. Run with --concurrency 1 to extract every file on the main thread\.$/,
    )
    expect(threads.attempts).toBe(0)
  })
})

describe("describeWorkerError", () => {
  const stack = new Error("escaped the scan")

  it.each<[string, unknown, string]>([
    [
      "a worker out of memory",
      Object.assign(
        new Error("Worker terminated due to reaching memory limit: JS heap out of memory"),
        {
          code: "ERR_WORKER_OUT_OF_MEMORY",
        },
      ),
      "ran out of memory: Worker terminated due to reaching memory limit: JS heap out of memory",
    ],
    [
      "an Error, by its stack",
      stack,
      `threw outside the scan's own error handling: ${stack.stack}`,
    ],
    ["a thrown null", null, "threw outside the scan's own error handling: null"],
    ["a thrown string", "boom", "threw outside the scan's own error handling: boom"],
  ])("describes %s", (_case, error, said) => {
    expect(describeWorkerError(error)).toBe(said)
  })
})

describe("a file whose extraction rejects on a parser worker", () => {
  it("rejects with the error one thread ends the run with, and the worker goes on", async () => {
    const files = ["a-ok.stub", "b-ok.stub"]
    const pool = await poolOver(files, STUB_PLUGIN, 1)

    expect(await answersOf(pool, files, [0, 5, 1])).toEqual([
      { kind: "ran" },
      {
        kind: "refused",
        said: expect.stringMatching(
          /^Internal error: asked to extract file 5 of a scan that discovered 2\n/,
        ),
      },
      { kind: "ran" },
    ])
    expect(threads.started).toHaveLength(1)
  })
})

describe("what a parser worker sends of a file", () => {
  /** Each message as the main thread receives it, sent the way `postMessage` clones it. */
  function sent(extraction: FileExtraction): unknown[] {
    const received: unknown[] = []
    sendExtraction(extraction, (message) => {
      received.push(structuredClone(message))
    })
    return received
  }

  const WITHDRAWN = {
    kind: "threw",
    message: expect.stringMatching(
      /^its extraction holds a value that cannot leave the parser worker: .*could not be cloned\. Run with --concurrency 1 to extract every file on the main thread\.$/,
    ),
    code: "extraction-uncloneable",
    timeoutEvents: [],
    classifyFailures: [],
  }
  const READ = {
    kind: "log",
    level: "debug",
    message: "read a.stub",
    meta: { file: "a.stub" },
  } as const
  const reader = () => "{}"

  it("leaves out the metadata a clone refuses, and keeps the line it was logged with", () => {
    expect(
      sent({
        fileId: 0,
        outcome: { kind: "unroutable" },
        events: [
          {
            kind: "resolver-log",
            plugin: "lang-stub",
            level: "warn",
            message: "tsconfig.json extends ./missing.json",
            meta: { reader },
          },
          READ,
        ],
      }),
    ).toEqual([
      {
        kind: "extracted",
        extraction: {
          fileId: 0,
          outcome: { kind: "unroutable" },
          events: [
            {
              kind: "resolver-log",
              plugin: "lang-stub",
              level: "warn",
              message: "tsconfig.json extends ./missing.json",
            },
            READ,
          ],
        },
      },
    ])
  })

  it.each<[string, FileExtraction["events"], FileExtraction["events"]]>([
    ["with what it said", [READ], [READ]],
    [
      "without what it said, where that cannot be cloned either",
      [READ, { ...READ, message: reader as unknown as string }],
      [],
    ],
  ])("withdraws a file whose outcome a clone refuses, %s", (_case, events, kept) => {
    const outcome = { kind: "vanished", detail: reader } as unknown as FileExtraction["outcome"]

    expect(sent({ fileId: 2, outcome, events })).toEqual([
      { kind: "extracted", extraction: { fileId: 2, outcome: WITHDRAWN, events: kept } },
    ])
  })

  const FAULTS = {
    timeoutEvents: [{ plugin: "effects-stub", target: "cache.get", line: 2 }],
    classifyFailures: [{ plugin: "effects-stub", target: "db.query", line: 1 }],
  }

  it.each<[string, object, object]>([
    [
      "that ran",
      { kind: "ran", result: { kind: "extracted", symbols: [{ reader }], ...FAULTS } },
      FAULTS,
    ],
    ["that threw", { kind: "threw", message: "walkBody blew up", code: reader, ...FAULTS }, FAULTS],
    [
      "that never parsed",
      { kind: "ran", result: { kind: "parse-failed", parseErrors: [{ reader }] } },
      {},
    ],
    [
      "whose overruns can be sent and whose failures cannot",
      {
        kind: "threw",
        message: "walkBody blew up",
        ...FAULTS,
        classifyFailures: [{ plugin: "effects-stub", target: reader }],
      },
      { timeoutEvents: FAULTS.timeoutEvents },
    ],
  ])(
    "keeps what the effect plugins got wrong in a file %s, of what a clone can carry",
    (_case, outcome, kept) => {
      const extraction = { fileId: 1, outcome, events: [] } as unknown as FileExtraction

      expect(sent(extraction)).toEqual([
        {
          kind: "extracted",
          extraction: { fileId: 1, outcome: { ...WITHDRAWN, ...kept }, events: [] },
        },
      ])
    },
  )
})
