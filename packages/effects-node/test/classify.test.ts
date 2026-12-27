import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type {
  CallArguments,
  CallCandidate,
  ImportEdge,
  ImportedValue,
  PackageReference,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyNodeCall } from "../src/index"

const DEFAULT_IMPORTS: Readonly<Record<string, string>> = {
  fs: "node:fs",
  cp: "node:child_process",
  cluster: "node:cluster",
  proc: "node:process",
  http: "node:http",
  https: "node:https",
  nodeCrypto: "node:crypto",
  timers: "node:timers",
  wait: "node:timers/promises",
  hooks: "node:perf_hooks",
  util: "node:util",
  fse: "fs-extra",
  gfs: "graceful-fs",
  execa: "execa",
  zx: "zx",
  crossSpawn: "cross-spawn",
  dotenv: "dotenv",
  Socket: "ws",
}

const IMPORTS: readonly ImportEdge[] = Object.entries(DEFAULT_IMPORTS).map(([name, source]) =>
  importEdge({ source, symbols: [`default as ${name}`] }),
)

const classify = (call: CallCandidate, imports: readonly ImportEdge[] = IMPORTS) =>
  classifyNodeCall(call, makeCtx({ imports: [...imports] }))

/** A call of `target` handed `args`, `null` standing for one the source does not spell. */
function calling(target: string, args: readonly (string | null)[] = [], more = {}): CallCandidate {
  return makeCall({ target, argumentCount: args.length, literalArgs: [...args], ...more })
}

const aGlobal = { unboundHead: true }

function spelled(answer: ReturnType<typeof classifyNodeCall>): string | null {
  if (answer === null) return null
  if ("declined" in answer) return `declined ${answer.declined}`
  const { effectId, confidence, derivedBy } = answer
  return [effectId, derivedBy.replace("effects-plugin:node:", ""), confidence].join(" ")
}

describe("classifyNodeCall — a function of the platform", () => {
  it.each<[string, readonly (string | null)[], string]>([
    ["fs.readFile", ["/etc/hosts", null], "fs.read fs.readFile:/etc/hosts high"],
    ["fs.readFileSync", [null], "fs.read fs.readFileSync:* high"],
    ["fs.promises.stat", ["a"], "fs.read fs.stat:a high"],
    ["fs.realpathSync.native", ["a"], "fs.read fs.realpathSync.native:a high"],
    ["fs.createReadStream", ["a"], "fs.read fs.createReadStream:a high"],
    ["fs.createWriteStream", ["a"], "fs.write fs.createWriteStream:a high"],
    ["fs.rm", ["a", null], "fs.write fs.rm:a high"],
    ["fs.rename", ["a", "b"], "fs.write fs.rename:b high"],
    ["fs.copyFileSync", ["a", "b"], "fs.write fs.copyFileSync:b high"],
    ["fs.open", ["a"], "fs.read fs.open:a high"],
    ["fs.open", ["a", "r"], "fs.read fs.open:a high"],
    ["fs.openSync", ["a", "r+"], "fs.write fs.openSync:a high"],
    ["fs.open", ["a", "wx", "438"], "fs.write fs.open:a high"],
    ["fs.open", ["a", null], "declined effects-plugin:node:open-flags"],
    ["gfs.writeFile", ["a", null], "fs.write fs.writeFile:a high"],
    ["fse.outputJson", ["a", null], "fs.write fs.outputJson:a high"],
    ["fse.pathExists", ["a"], "fs.read fs.pathExists:a high"],
    ["fse.move", ["a", "b"], "fs.write fs.move:b high"],
    ["cp.exec", ["git log"], "process.spawn child_process.exec:git log high"],
    ["cp.execFileSync", ["git", null], "process.spawn child_process.execFileSync:git high"],
    ["cp.fork", [null], "process.spawn child_process.fork:* high"],
    ["cluster.fork", [], "process.spawn cluster.fork high"],
    ["execa.execaSync", ["npm", null], "process.spawn execa.execaSync:npm high"],
    ["execa.$", ["npm ci"], "process.spawn execa.$:npm ci high"],
    ["execa.$.sync", ["npm ci"], "process.spawn execa.$.sync:npm ci high"],
    ["execa.$.s", ["npm ci"], "process.spawn execa.$.s:npm ci high"],
    ["execa", ["npm", null], "process.spawn execa:npm high"],
    ["execa.command", ["npm ci"], "process.spawn execa.command:npm ci high"],
    ["execa.commandSync", ["npm ci"], "process.spawn execa.commandSync:npm ci high"],
    ["execa.sync", ["ls"], "process.spawn execa.sync:ls high"],
    ["execa.node", ["a.js"], "process.spawn execa.node:a.js high"],
    ["execa.shell", ["npm ci"], "process.spawn execa.shell:npm ci high"],
    ["zx.$", ["npm ci"], "process.spawn zx.$:npm ci high"],
    ["zx.$.sync", ["npm ci"], "process.spawn zx.$.sync:npm ci high"],
    ["crossSpawn", ["npm", null], "process.spawn cross-spawn:npm high"],
    ["crossSpawn.sync", ["npm"], "process.spawn cross-spawn.sync:npm high"],
    ["proc.exit", ["1"], "process.exit process.exit:1 high"],
    ["proc.loadEnvFile", [".env.local"], "env.write process.loadEnvFile high"],
    ["dotenv.config", [], "env.write dotenv.config high"],
    ["nodeCrypto.randomBytes", ["16"], "random crypto.randomBytes high"],
    ["nodeCrypto.webcrypto.getRandomValues", [null], "random crypto.getRandomValues high"],
    ["timers.setInterval", [null, "10"], "time.timer setInterval high"],
    ["wait.setTimeout", ["10"], "time.timer timers/promises.setTimeout high"],
    ["wait.scheduler.wait", ["10"], "time.timer timers/promises.scheduler.wait high"],
    ["hooks.performance.now", [], "time.now performance.now high"],
  ])("reads %s(%j) through its module", (target, args, expected) => {
    expect(spelled(classify(calling(target, args)))).toBe(expected)
  })

  it.each<[string, readonly (string | null)[], string]>([
    ["process.exit", [], "process.exit process.exit high"],
    ["process.abort", [], "process.exit process.abort high"],
    ["process.kill", ["1", "SIGKILL"], "process.signal process.kill:SIGKILL high"],
    ["process.kill", [null], "process.signal process.kill high"],
    ["process.on", ["SIGTERM", null], "process.signal process.on:SIGTERM high"],
    [
      "process.prependOnceListener",
      ["SIGUSR2", null],
      "process.signal process.prependOnceListener:SIGUSR2 high",
    ],
    ["process.on.once", ["SIGINT", null], "process.signal process.once:SIGINT high"],
    ["process.on", [null, null], "declined effects-plugin:node:process-event"],
    ["globalThis.process.exit", ["1"], "process.exit process.exit:1 high"],
    ["setTimeout", [null, "10"], "time.timer setTimeout high"],
    ["window.setTimeout", [null, "10"], "time.timer setTimeout high"],
    ["setImmediate", [null], "time.timer setImmediate high"],
    ["Date.now", [], "time.now Date.now high"],
    ["Date", [null], "time.now Date high"],
    ["performance.now", [], "time.now performance.now high"],
    ["process.hrtime.bigint", [], "time.now process.hrtime.bigint high"],
    ["Temporal.Now.instant", [], "time.now Temporal.Now.instant high"],
    ["Math.random", [], "random Math.random high"],
    ["crypto.randomUUID", [], "random crypto.randomUUID high"],
  ])("reads the global %s(%j)", (target, args, expected) => {
    expect(spelled(classify(calling(target, args, aGlobal), []))).toBe(expected)
  })

  it.each<[string, readonly (string | null)[], object, string | null]>([
    ["Date", [], aGlobal, "time.now Date high"],
    ["Date", ["2020-01-01"], aGlobal, null],
    ["WebSocket", ["wss://a.test"], aGlobal, "network.ws WebSocket:wss://a.test high"],
    ["Socket", [null], {}, "network.ws ws:* high"],
    ["Socket.WebSocket", ["wss://a.test"], {}, "network.ws ws.WebSocket:wss://a.test high"],
    ["fs.ReadStream", ["a"], {}, null],
  ])("reads new %s(%j)", (target, args, more, expected) => {
    expect(spelled(classify(calling(target, args, { inNew: true, ...more })))).toBe(expected)
  })

  it.each<[string, CallCandidate]>([
    ["a function of the platform's with no effect", calling("fs.close", ["3"])],
    ["a signal the process stops listening to", calling("process.off", ["SIGTERM"], aGlobal)],
    ["an event of the process's that is no signal", calling("process.on", ["exit", null], aGlobal)],
    ["a member of a global that draws nothing", calling("Math.max", ["1", "2"], aGlobal)],
    ["what a time read is asked for", calling("Temporal.Now.instant.toString", [], aGlobal)],
    ["the time zone", calling("Temporal.Now.timeZoneId", [], aGlobal)],
    [
      "a function that starts commands given its options",
      calling("execa.$", [null], { objectArgs: [{ cwd: "packages" }] }),
    ],
    [
      "one given options another object is spread into",
      calling("zx.$", [null], { openObjectArgs: [{ members: {}, settled: [] }] }),
    ],
    ["a module's name where nothing imports it", calling("child_process.exec", ["ls"], aGlobal)],
    ["a parameter named as an import is", calling("fs.readFile", ["a"], { localHead: true })],
    ["a name the module declares", calling("setTimeout", ["1"])],
    ["another module's function", calling("readFile", ["a"])],
  ])("leaves alone %s", (_label, call) => {
    const mine = importEdge({ source: "./files", symbols: ["readFile"] })
    expect(classify(call, [...IMPORTS, mine])).toBeNull()
  })

  it.each([
    ["named", importEdge({ source: "node:fs/promises", symbols: ["readFile as load"] }), "load"],
    ["named promises", importEdge({ source: "fs", symbols: ["promises as fsp"] }), "fsp.readFile"],
    [
      "namespace",
      importEdge({ source: "fs", symbols: "*", namespaceBinding: "files" }),
      "files.readFile",
    ],
    [
      "re-exported",
      importEdge({
        source: "./platform",
        symbols: ["read"],
        origins: new Map([["read", "node:fs"]]),
        originNames: new Map([["read", "readFile"]]),
      }),
      "read",
    ],
  ])("reads one through a %s import", (_label, edge, target) => {
    expect(spelled(classify(calling(target, ["a"]), [edge]))).toBe("fs.read fs.readFile:a high")
  })
})

describe("classifyNodeCall — a function of a module required in place", () => {
  const requiring = (args?: CallArguments, target = "require") => ({
    receiverCall: { target, line: 1, ...(args === undefined ? {} : { args }) },
  })
  const loading = (specifier: string | null) =>
    requiring({ argumentCount: 1, literalArgs: [specifier] })

  it.each<[string, string, object, string | null]>([
    ["dotenv", "require.config", loading("dotenv"), "env.write dotenv.config high"],
    [
      "node:child_process",
      "require.execSync",
      loading("node:child_process"),
      "process.spawn child_process.execSync:a high",
    ],
    [
      "one a function's own const holds",
      "cp.exec",
      { ...loading("child_process"), localHead: true },
      "process.spawn child_process.exec:a high",
    ],
    ["another module", "require.exec", loading("./sql"), null],
    ["one the call does not spell", "require.exec", loading(null), null],
    ["one the language plugin does not say", "require.exec", requiring(), null],
  ])("reads %s", (_label, target, more, expected) => {
    expect(spelled(classify(calling(target, ["a"], more), []))).toBe(expected)
  })
})

describe("classifyNodeCall — how a file is opened", () => {
  it.each<[readonly string[], object]>([
    [["a"], { effectId: "fs.read" }],
    [["a", "r"], { effectId: "fs.read" }],
    [["a", "w"], { effectId: "fs.write", clauses: ["flags.w"] }],
    [["a", "a+"], { effectId: "fs.write", clauses: ["flags.a+"] }],
  ])("names the flags that write, for %j", (args, opened) => {
    expect(classify(calling("fs.openSync", args))).toEqual({
      ...opened,
      confidence: "high",
      derivedBy: "effects-plugin:node:fs.openSync:a",
    })
  })
})

describe("classifyNodeCall — a request of http and https", () => {
  it.each<[string, Partial<CallCandidate>, string, string]>([
    ["https.get", { literalArgs: ["https://a.test/x", null] }, "GET", "https://a.test/x"],
    ["http.request", { literalArgs: ["http://a.test/x"] }, "GET", "http://a.test/x"],
    [
      "http.request",
      { literalArgs: [null, null], templateArgs: [["", "/users/", ""], null] },
      "*",
      "*/users/*",
    ],
    [
      "http.request",
      {
        literalArgs: [null, null, null],
        objectArgs: [null, { method: "post" }, null],
      },
      "POST",
      "*",
    ],
    [
      "https.request",
      {
        literalArgs: [null, null],
        objectArgs: [{ hostname: "a.test", host: "b.test", port: "8443", path: null }, null],
        objectTemplateArgs: [{ path: ["/users/", ""] }, null],
      },
      "GET",
      "https://a.test:8443/users/*",
    ],
    [
      "http.request",
      { literalArgs: [null], objectArgs: [{ host: null, path: "/users", method: "PUT" }] },
      "PUT",
      "*/users",
    ],
    ["http.request", { literalArgs: [null], objectArgs: [{}] }, "GET", "http://localhost/"],
    ["http.request", { literalArgs: [null] }, "*", "*"],
    [
      "http.request",
      {
        literalArgs: [null],
        objectArgs: [{ host: "localhost", port: "3000", path: null }],
        objectTemplateArgs: [{ path: ["", "/users"] }],
      },
      "GET",
      "*/users",
    ],
    [
      "http.request",
      {
        literalArgs: [null],
        objectArgs: [{ host: "a.test", path: null }],
        objectTemplateArgs: [{ path: ["", "/users"] }],
      },
      "GET",
      "http://a.test/*/users",
    ],
    ["http.request", { literalArgs: [null], objectArgs: [{ host: null, path: null }] }, "GET", "*"],
    ["http.get", { literalArgs: [null] }, "GET", "*"],
    [
      "http.get",
      { literalArgs: [null], objectArgs: [{ path: "/users/1", method: "DELETE" }] },
      "DELETE",
      "http://localhost/users/1",
    ],
    [
      "http.get",
      { literalArgs: ["http://a.test/x", null], objectArgs: [null, { method: "post" }] },
      "POST",
      "http://a.test/x",
    ],
    [
      "http.get",
      { literalArgs: ["http://a.test/x", null], objectArgs: [null, { method: null }] },
      "*",
      "http://a.test/x",
    ],
    [
      "http.get",
      {
        literalArgs: ["http://a.test/x", null],
        openObjectArgs: [null, { members: {}, settled: [] }],
      },
      "GET",
      "http://a.test/x",
    ],
  ])("reads %s %j", (target, args, method, url) => {
    const argumentCount = args.literalArgs?.length ?? 0
    expect(classify(makeCall({ target, argumentCount, ...args }))).toEqual({
      effectId: "network.http",
      confidence: "high",
      derivedBy: `effects-plugin:node:${target}:${method}:${url}`,
      request: { protocol: "http", method, url },
    })
  })
})

describe("classifyNodeCall — a function promisify gives back", () => {
  const made = (written: string | null, target = "util.promisify") => ({
    calleeCall: {
      target,
      line: 1,
      args: { argumentCount: 1, literalArgs: [null], pathArgs: [written] },
    },
  })

  it.each<[string, string | null, string | null]>([
    ["one of a module's", "cp.exec", "process.spawn child_process.exec:ls high"],
    ["one of the file's", "fs.readFile", "fs.read fs.readFile:ls high"],
    ["a global one", "setTimeout", "time.timer setTimeout high"],
    ["one of no platform", "run", null],
    ["one it does not name", null, null],
  ])("is read as %s", (_label, written, expected) => {
    expect(spelled(classify(calling("execAsync", ["ls"], made(written))))).toBe(expected)
  })

  it.each<[string, PackageReference, string | null]>([
    [
      "a module's",
      { source: "node:child_process", imported: "*", written: "require.exec" },
      "process.spawn child_process.exec:ls high",
    ],
    ["another module's", { source: "./sql", imported: "*", written: "require.exec" }, null],
  ])("is read as %s function required in place", (_label, required, expected) => {
    const args = { argumentCount: 1, literalArgs: [null], requiredArgs: [required] }
    const call = { calleeCall: { target: "util.promisify", line: 1, args } }
    expect(spelled(classify(calling("execAsync", ["ls"], call)))).toBe(expected)

    const value: ImportedValue = {
      call: { written: "promisify", source: "util", imported: "promisify" },
      args,
    }
    const edge = importEdge({
      source: "./exec",
      symbols: ["execAsync"],
      values: new Map([["execAsync", value]]),
    })
    expect(spelled(classify(calling("execAsync", ["ls"]), [edge]))).toBe(expected)
  })

  it("is nothing where another function gives it back", () => {
    const wrapped = made("cp.exec", "wrap")
    expect(classify(calling("execAsync", ["ls"], wrapped))).toBeNull()
  })

  it("is nothing where the file declares the name it is handed", () => {
    const call = calling("sleep", ["1"], made("setTimeout"))
    const ctx = makeCtx({ imports: [...IMPORTS], declared: new Set(["setTimeout"]) })
    expect(classifyNodeCall(call, ctx)).toBeNull()
  })

  it.each<[string, string, string, string | null]>([
    ["exec", "util", "promisify", "process.spawn child_process.exec:ls medium"],
    ["files.readFile", "node:util", "promisify", "fs.read fs.readFile:ls medium"],
    ["handler", "util", "promisify", null],
    ["exec", "./util", "promisify", null],
  ])(
    "is read by its name alone where another module makes it of %s from %s",
    (written, source, imported, expected) => {
      const value: ImportedValue = {
        call: { written: "promisify", source, imported },
        args: { argumentCount: 1, literalArgs: [null], pathArgs: [written] },
      }
      const edge = importEdge({
        source: "./exec",
        symbols: ["execAsync"],
        values: new Map([["execAsync", value]]),
      })
      expect(spelled(classify(calling("execAsync", ["ls"]), [edge]))).toBe(expected)
    },
  )
})

describe("classifyNodeCall — a function its options are bound to", () => {
  const options = { argumentCount: 1, literalArgs: [null], objectArgs: [{ cwd: "packages" }] }
  const words = { argumentCount: 1, literalArgs: ["npm ci"] }

  it.each<[string, string, CallArguments | undefined, string | null]>([
    ["zx's $", "zx.$", options, "process.spawn zx.$:ls high"],
    ["execa's", "execa.execa", options, "process.spawn execa.execa:ls high"],
    ["a command's result", "zx.$", words, null],
    ["one handed what the source does not say", "zx.$", undefined, null],
    ["another function", "fs.readFile", options, null],
  ])("reads %s", (_label, target, args, expected) => {
    const calleeCall = { target, line: 1, ...(args === undefined ? {} : { args }) }
    expect(spelled(classify(calling("run", ["ls"], { calleeCall })))).toBe(expected)
  })

  it("reads one another module makes", () => {
    const value: ImportedValue = {
      call: { written: "$", source: "zx", imported: "$" },
      args: options,
    }
    const edge = importEdge({
      source: "./shell",
      symbols: ["quiet"],
      values: new Map([["quiet", value]]),
    })
    expect(spelled(classify(calling("quiet", ["ls"]), [edge]))).toBe("process.spawn zx.$:ls high")
  })
})

describe("classifyNodeCall — a method of what the platform gives", () => {
  it.each<[string, Partial<CallCandidate>, string | null]>([
    ["ws.send", { receiverType: "WebSocket" }, "network.ws WebSocket.send high"],
    ["ws.send", { receiverType: "Socket" }, "network.ws ws.send high"],
    ["ws.close", { receiverType: "WebSocket" }, null],
    ["file.write", { receiverType: "fs.promises.FileHandle" }, "fs.write fs.FileHandle.write high"],
    [
      "file.readLines",
      { receiverType: "fs.promises.FileHandle" },
      "fs.read fs.FileHandle.readLines high",
    ],
    ["file.close", { receiverType: "fs.promises.FileHandle" }, null],
    [
      "child.kill",
      { receiverType: "cp.ChildProcess" },
      "process.signal child_process.ChildProcess.kill high",
    ],
    [
      "child.kill",
      { receiverCall: { target: "cp.spawn", line: 1 } },
      "process.signal child_process.spawn.kill high",
    ],
    [
      "file.write",
      { receiverAwaitedCall: { target: "fs.promises.open", line: 1 } },
      "fs.write fs.FileHandle.write high",
    ],
    ["file.write", { receiverAwaitedCall: { target: "openLog", line: 1 } }, null],
    ["child.on", { receiverCall: { target: "cp.spawn", line: 1 } }, null],
    ["cache.kill", { receiverCall: { target: "makeCache", line: 1 } }, null],
  ])("reads %s of %j", (target, receiver, expected) => {
    expect(spelled(classify(calling(target, [], receiver)))).toBe(expected)
  })

  it("leaves alone a type of the file's own by a global's name", () => {
    const call = calling("ws.send", [null], { receiverType: "WebSocket" })
    expect(classifyNodeCall(call, makeCtx({ declared: new Set(["WebSocket"]) }))).toBeNull()
  })

  it("reads one another module holds", () => {
    const value: ImportedValue = {
      call: { written: "spawn", source: "node:child_process", imported: "spawn" },
    }
    const edge = importEdge({
      source: "./child",
      symbols: ["child"],
      values: new Map([["child", value]]),
    })
    expect(spelled(classify(calling("child.kill"), [edge]))).toBe(
      "process.signal child_process.spawn.kill high",
    )
  })
})
