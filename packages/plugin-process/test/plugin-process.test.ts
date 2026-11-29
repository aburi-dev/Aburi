import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { useScratchWorkspace } from "@aburi/test-support"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  createPluginProcess,
  isPluginProcessError,
  type PluginProcess,
  PluginProcessError,
  type PluginProcessErrorCode,
  type PluginProcessOptions,
  type StartingProcess,
} from "../src"
import { isRunning } from "./processes"

const PEER = fileURLToPath(new URL("./fixtures/peer.mjs", import.meta.url))
const NAME = `${process.execPath} ${PEER}`

const scratch = useScratchWorkspace("plugin-process")
let opened: PluginProcess[] = []

afterEach(async () => {
  await Promise.all(opened.map((plugin) => plugin.close()))
  opened = []
})

function peer(options: Partial<PluginProcessOptions> = {}, flags: string[] = []): PluginProcess {
  const plugin = createPluginProcess({
    command: process.execPath,
    args: [PEER, ...flags],
    ...options,
  })
  opened.push(plugin)
  return plugin
}

describe("a plugin process", () => {
  it("sends each request as one JSON-RPC line, leaving out params it was not given", async () => {
    const plugin = peer()

    expect(await plugin.request("request", { file: "a.py" })).toBe(
      '{"jsonrpc":"2.0","id":1,"method":"request","params":{"file":"a.py"}}',
    )
    expect(await plugin.request("request")).toBe('{"jsonrpc":"2.0","id":2,"method":"request"}')
  })

  it("matches answers that come back out of order to their requests, on one process", async () => {
    const plugin = peer()
    const pid = await plugin.request("pid")

    const answers = await Promise.all([
      plugin.request("delay", { ms: 200, value: "slow" }),
      plugin.request("delay", { ms: 0, value: "fast" }),
      plugin.request("crlf"),
    ])

    expect(answers).toEqual(["slow", "fast", "ok"])
    expect(await plugin.request("pid")).toBe(pid)
  })

  it("rejects a request answered with an error and keeps the process", async () => {
    const plugin = peer()
    const pid = await plugin.request("pid")

    await expect(plugin.request("fail", { message: "no tree for a.py" })).rejects.toMatchObject({
      code: "error-response",
      message: `${NAME} answered fail with an error: no tree for a.py`,
      rpcError: { code: -32000, message: "no tree for a.py" },
    })
    expect(await plugin.request("pid")).toBe(pid)
  })

  it.each<[string, Partial<PluginProcessOptions>, string, unknown, PluginProcessErrorCode, RegExp]>(
    [
      [
        "exits",
        {},
        "crash",
        { code: 3, stderr: "boom\n" },
        "exited",
        /exited with code 3\. It wrote on stderr:\nboom$/,
      ],
      [
        "answers nothing in time",
        {},
        "hang",
        undefined,
        "timeout",
        /did not answer hang within 300ms$/,
      ],
      [
        "writes a line over maxResponseBytes",
        { maxResponseBytes: 1_024 },
        "big",
        { text: "x", times: 2_048 },
        "oversize",
        /wrote a line longer than maxResponseBytes \(1024 bytes\)$/,
      ],
      [
        "writes a line over maxResponseBytes across several reads",
        { maxResponseBytes: 100_000 },
        "big",
        { text: "x", times: 300_000 },
        "oversize",
        /wrote a line longer than maxResponseBytes \(100000 bytes\)$/,
      ],
      [
        "writes a line that is no answer",
        {},
        "garbage",
        undefined,
        "protocol",
        /answers no request it was sent: Traceback \(most recent call last\):$/,
      ],
    ],
  )(
    "rejects a request when the process %s, and starts another for the next",
    async (_, options, method, params, code, says) => {
      const plugin = peer(options)
      const pid = await plugin.request("pid")

      const failed = plugin.request(method, params, method === "hang" ? { timeoutMs: 300 } : {})

      await expect(failed).rejects.toBeInstanceOf(PluginProcessError)
      await expect(failed).rejects.toMatchObject({ code, message: expect.stringMatching(says) })
      const next = await plugin.request("pid")
      expect(next).not.toBe(pid)
      await expect.poll(() => isRunning(pid as number)).toBe(false)
    },
  )

  it("answers with a line of several reads whose multi-byte characters straddle them", async () => {
    const plugin = peer()
    const text = "€".repeat(400_000)

    expect(await plugin.request("big", { text: "€", times: 400_000 })).toBe(text)
  })

  it.each<[string, string]>([
    ["null", "null"],
    ["an array", "[]"],
    ["a string id", '{"id":"$ID","result":1}'],
    ["neither result nor error", '{"id":$ID}'],
    ["both result and error", '{"id":$ID,"result":1,"error":{"code":1,"message":"no"}}'],
    ["an error that is not an error object", '{"id":$ID,"error":"no"}'],
    ["an error with no integer code", '{"id":$ID,"error":{"code":"E1","message":"no"}}'],
    ["an id no request waits on", '{"id":999,"result":1}'],
  ])("ends the process on a line on stdout that is %s", async (_, line) => {
    const plugin = peer()
    const pid = (await plugin.request("pid")) as number

    await expect(plugin.request("say", { line })).rejects.toMatchObject({
      code: "protocol",
      message: expect.stringContaining("answers no request it was sent: "),
    })
    await expect.poll(() => isRunning(pid)).toBe(false)
  })

  it("rejects every request still waiting when the process ends", async () => {
    const plugin = peer()
    const outcomes = await Promise.allSettled([
      plugin.request("delay", { ms: 10_000, value: "never" }),
      plugin.request("crash", { code: 1, stderr: "" }),
    ])

    expect(outcomes.map((outcome) => outcome.status === "rejected" && outcome.reason)).toEqual([
      expect.objectContaining({ code: "exited", message: `${NAME} exited with code 1` }),
      expect.objectContaining({ code: "exited", message: `${NAME} exited with code 1` }),
    ])
  })

  it("stops starting a process that ends three times without answering, until it is closed", async () => {
    const starts = join(scratch.root, "starts")
    const plugin = peer({ env: { PEER_STARTS: starts } }, ["--exit-at-start"])

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(plugin.request("pid")).rejects.toMatchObject({ code: "exited" })
    }
    await expect(plugin.request("pid")).rejects.toMatchObject({
      code: "abandoned",
      message: `${NAME} --exit-at-start ended 3 times without answering a request, so no more are sent to it. The last time: ${NAME} --exit-at-start exited with code 4`,
    })
    expect(await readFile(starts, "utf8")).toBe("xxx")

    await plugin.close()
    await expect(plugin.request("pid")).rejects.toMatchObject({ code: "exited" })
    expect(await readFile(starts, "utf8")).toBe("xxxx")
  })

  it("abandons only processes that end without answering three times in a row", async () => {
    const plugin = peer()
    const crash = () =>
      expect(plugin.request("crash", { code: 1, stderr: "" })).rejects.toMatchObject({
        code: "exited",
      })

    await crash()
    await crash()
    await plugin.request("pid")
    await crash()
    await crash()
    await crash()
    expect(await plugin.request("pid")).toEqual(expect.any(Number))
  })

  it("counts a process that answered only its onStart as one that answered nothing", async () => {
    const starts = join(scratch.root, "starts")
    const plugin = peer({
      env: { PEER_STARTS: starts },
      onStart: (started) => started.request("pid"),
    })
    const crash = () => plugin.request("crash", { code: 1, stderr: "" })

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(crash()).rejects.toMatchObject({ code: "exited" })
    }
    await expect(crash()).rejects.toMatchObject({
      code: "abandoned",
      message: `${NAME} ended 3 times without answering a request, so no more are sent to it. The last time: ${NAME} exited with code 1`,
    })
    expect(await readFile(starts, "utf8")).toBe("xxx")
  })

  it("runs onStart once on each process it starts, before the requests that wait for it", async () => {
    const starts: unknown[] = []
    const plugin = peer({
      onStart: async (started) => {
        starts.push(await started.request("pid"))
        await started.request("remember", { value: "/repo" })
      },
    })

    expect(await Promise.all([plugin.request("recall"), plugin.request("recall")])).toEqual([
      "/repo",
      "/repo",
    ])
    await expect(plugin.request("crash", { code: 1, stderr: "" })).rejects.toMatchObject({
      code: "exited",
    })
    expect(await plugin.request("recall")).toBe("/repo")
    expect(starts).toHaveLength(2)
    expect(starts[1]).not.toBe(starts[0])
  })

  it("resolves start and sends requests once onStart has finished, the wait not counting against them", async () => {
    let runs = 0
    let finished = false
    const plugin = peer({
      onStart: async (started) => {
        runs += 1
        await started.request("delay", { ms: 600, value: null })
        finished = true
      },
    })
    const sent = plugin.request("pid", undefined, { timeoutMs: 300 }).then(() => finished)

    await Promise.all([plugin.start(), plugin.start()])

    expect([runs, finished]).toEqual([1, true])
    expect(await sent).toBe(true)
    expect(runs).toBe(1)
  })

  it("resolves start without onStart once the process is started, and sends the next request to it", async () => {
    const starts = join(scratch.root, "starts")
    const plugin = peer({ env: { PEER_STARTS: starts } })

    await plugin.start()

    expect(await plugin.request("pid")).toEqual(expect.any(Number))
    expect(await readFile(starts, "utf8")).toBe("x")
  })

  it.each<[string, Partial<PluginProcessOptions>, unknown]>([
    ["resolves start without onStart, which asks it nothing", {}, "resolved"],
    [
      "rejects start whose onStart asks it something",
      { onStart: (started) => started.request("pid") },
      expect.objectContaining({
        code: "start-failed",
        message: `Could not start ${NAME} --exit-at-start: onStart failed: ${NAME} --exit-at-start exited with code 4`,
      }),
    ],
    [
      "rejects start at once whose onStart waits on something else",
      { onStart: () => new Promise(() => {}) },
      expect.objectContaining({
        code: "start-failed",
        message: `Could not start ${NAME} --exit-at-start: onStart failed: ${NAME} --exit-at-start exited with code 4`,
      }),
    ],
  ])("%s, for a process that exits as it starts", async (_, options, outcome) => {
    const plugin = peer(options, ["--exit-at-start"])

    expect(
      await plugin.start().then(
        () => "resolved",
        (error: unknown) => error,
      ),
    ).toEqual(outcome)
  })

  it.each<[string, (plugin: PluginProcess) => Promise<unknown>, Partial<PluginProcessOptions>]>([
    ["start", (plugin) => plugin.start(), {}],
    ["a request", (plugin) => plugin.request("pid"), {}],
    ["start through an onStart", (plugin) => plugin.start(), { onStart: (s) => s.request("pid") }],
    [
      "a request through an onStart",
      (plugin) => plugin.request("pid"),
      { onStart: (s) => s.request("pid") },
    ],
  ])(
    "fails %s with only the start failure when the command cannot be started",
    async (_, call, options) => {
      const plugin = peer({ command: "aburi-no-such-command", args: [], ...options })

      await expect(call(plugin)).rejects.toMatchObject({
        code: "start-failed",
        message: "Could not start aburi-no-such-command: spawn aburi-no-such-command ENOENT",
      })
    },
  )

  it.each<[string, (started: StartingProcess) => Promise<unknown>, string]>([
    [
      "rejects",
      async () => {
        throw new Error("no workspace")
      },
      "no workspace",
    ],
    [
      "throws before it returns a promise",
      () => {
        throw new Error("no workspace")
      },
      "no workspace",
    ],
    [
      "meets an error answer",
      (started) => started.request("fail", { message: "no workspace" }),
      `${NAME} answered fail with an error: no workspace`,
    ],
    [
      "meets the process exiting",
      (started) => started.request("crash", { code: 2, stderr: "" }),
      `${NAME} exited with code 2`,
    ],
    [
      "meets the process answering nothing in time",
      (started) => started.request("hang", undefined, { timeoutMs: 100 }),
      `${NAME} did not answer hang within 100ms`,
    ],
  ])(
    "fails the start of a process whose onStart %s, counting it as one that answered nothing",
    async (_, onStart, reason) => {
      const plugin = peer({ onStart })
      const failed = `Could not start ${NAME}: onStart failed: ${reason}`

      await expect(plugin.start()).rejects.toMatchObject({ code: "start-failed", message: failed })
      for (let attempt = 1; attempt < 3; attempt++) {
        await expect(plugin.request("pid")).rejects.toMatchObject({
          code: "start-failed",
          message: failed,
        })
      }
      await expect(plugin.request("pid")).rejects.toMatchObject({
        code: "abandoned",
        message: `${NAME} ended 3 times without answering a request, so no more are sent to it. The last time: ${failed}`,
      })
    },
  )

  it.each<[string, (started: StartingProcess, plugin: PluginProcess) => Promise<unknown>]>([
    ["sends nothing and never finishes", () => new Promise(() => {})],
    [
      "waits on the helper's own request after its last answer",
      async (started, plugin) => {
        // Its own wait, so that a slow start of the process is not what the bound catches.
        await started.request("pid", undefined, { timeoutMs: 30_000 })
        await plugin.request("pid")
      },
    ],
  ])("fails the start of a process whose onStart %s", async (_, onStart) => {
    const plugin: PluginProcess = peer({
      timeoutMs: 300,
      onStart: (started) => onStart(started, plugin),
    })

    await expect(plugin.start()).rejects.toMatchObject({
      code: "start-failed",
      message: `Could not start ${NAME}: onStart failed: it neither sent a request nor finished for 300ms`,
    })
  })

  it.each<[string, (started: StartingProcess) => Promise<unknown>]>([
    ["waits on the process", (started) => started.request("hang")],
    ["waits on something else", () => new Promise(() => {})],
  ])(
    "rejects with closed the requests waiting on an onStart that %s when close interrupts it",
    async (_, onStart) => {
      const plugin = peer({ onStart })
      const waiting = expect(plugin.request("pid")).rejects.toMatchObject({
        code: "closed",
        message: `${NAME} was closed before it answered`,
      })

      await plugin.close()

      await waiting
    },
  )

  it("counts a command that spawn refuses outright as a start that failed", async () => {
    const plugin = peer({ command: "", args: [] })

    for (let attempt = 0; attempt < 3; attempt++) {
      await expect(plugin.request("pid")).rejects.toMatchObject({
        code: "start-failed",
        message: expect.stringMatching(/^Could not start : /),
      })
    }
    await expect(plugin.request("pid")).rejects.toMatchObject({ code: "abandoned" })
  })

  it("ends the process on close, rejecting what it has not answered, and starts another after", async () => {
    const plugin = peer()
    const pid = (await plugin.request("pid")) as number
    const hanging = expect(plugin.request("hang")).rejects.toMatchObject({
      code: "closed",
      message: `${NAME} was closed before it answered`,
    })

    await plugin.close()

    await hanging
    expect(isRunning(pid)).toBe(false)
    expect(await plugin.request("pid")).not.toBe(pid)
  })

  it("kills on close a process that holds SIGTERM and outlives its stdin", async () => {
    const plugin = peer({}, ["--hold"])
    const pid = (await plugin.request("pid")) as number

    await plugin.close()

    expect(isRunning(pid)).toBe(false)
  })

  it("waits on close for a process it is still ending as well as the one running", async () => {
    const plugin = peer({}, ["--hold"])
    const first = (await plugin.request("pid")) as number
    await expect(plugin.request("hang", undefined, { timeoutMs: 100 })).rejects.toMatchObject({
      code: "timeout",
    })
    const second = (await plugin.request("pid")) as number

    await plugin.close()

    expect(second).not.toBe(first)
    expect([isRunning(first), isRunning(second)]).toEqual([false, false])
  })

  // Node never closes descriptors 0 to 2 on Windows, so the peer cannot stop reading its stdin there.
  it.skipIf(process.platform === "win32")(
    "ends a process that stops reading its stdin, saying so",
    async () => {
      const plugin = peer({}, ["--stay"])
      await plugin.request("deafen")

      await expect(plugin.request("pid")).rejects.toMatchObject({
        code: "exited",
        message: expect.stringMatching(/ended on SIGTERM\. Its stdin had closed: .*EPIPE/),
      })
    },
  )

  it.skipIf(process.platform === "win32")(
    "ends a process whose launcher leaves its parser holding its pipes",
    async () => {
      const plugin = createPluginProcess({
        command: "sh",
        args: ["-c", `"${process.execPath}" "${PEER}" --hold; true`],
      })
      const parser = (await plugin.request("pid")) as number

      try {
        await plugin.close()
      } finally {
        process.kill(parser, "SIGKILL")
      }
    },
  )

  it("merges its environment over the host's, leaving out a variable set to undefined", async () => {
    vi.stubEnv("PEER_KEPT", "host")
    vi.stubEnv("PEER_GONE", "host")
    vi.stubEnv("Peer_Folded", "host")
    try {
      const plugin = peer({
        env: { PEER_PROBE: "set", PEER_GONE: undefined, PEER_FOLDED: undefined },
      })
      const read = (name: string) => plugin.request("env", { name })

      expect(await read("PEER_PROBE")).toBe("set")
      expect(await read("PEER_KEPT")).toBe("host")
      expect(await read("PEER_GONE")).toBeNull()
      expect(await read("Peer_Folded")).toBe(process.platform === "win32" ? null : "host")
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("reads a timeoutMs too long for a timer as the longest one", async () => {
    const plugin = peer({ timeoutMs: Number.MAX_SAFE_INTEGER })

    expect(await plugin.request("delay", { ms: 50, value: "waited" })).toBe("waited")
    expect(await plugin.request("delay", { ms: 50, value: "again" }, { timeoutMs: 2 ** 32 })).toBe(
      "again",
    )
  })

  it("refuses a request whose timeoutMs is not a positive integer", async () => {
    const plugin = peer()

    await expect(plugin.request("pid", undefined, { timeoutMs: 0 })).rejects.toThrow(
      new RangeError("timeoutMs must be a positive integer (got 0)"),
    )
  })

  it.each<[Partial<PluginProcessOptions>, string]>([
    [{ timeoutMs: 0 }, "timeoutMs must be a positive integer (got 0)"],
    [{ timeoutMs: 1.5 }, "timeoutMs must be a positive integer (got 1.5)"],
    [{ maxResponseBytes: -1 }, "maxResponseBytes must be a positive integer (got -1)"],
  ])("refuses the options %o", (options, says) => {
    expect(() => createPluginProcess({ command: process.execPath, ...options })).toThrow(
      new RangeError(says),
    )
  })
})

describe("isPluginProcessError", () => {
  it.each<[string, unknown, boolean]>([
    ["one of its own", new PluginProcessError("ended", "exited"), true],
    [
      "one from another copy of the package",
      Object.assign(new Error("ended"), { name: "PluginProcessError", code: "timeout" }),
      true,
    ],
    [
      "one so named with a code of no plugin process",
      Object.assign(new Error("ended"), { name: "PluginProcessError", code: "ENOENT" }),
      false,
    ],
    ["another error", new TypeError("ended"), false],
    ["a value that is no error", { name: "PluginProcessError", code: "exited" }, false],
  ])("recognises %s: %s", (_, error, recognised) => {
    expect(isPluginProcessError(error)).toBe(recognised)
  })
})
