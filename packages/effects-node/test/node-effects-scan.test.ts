import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Config } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { nodeEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("node-effects")

const scanWorkspace = (config: Config = {}) =>
  scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin], effects: [nodeEffectsPlugin] },
    config,
  )

/** Each Symbol's effects and the calls no plugin claims, for the Symbols that have either. */
async function readOf(config?: Config): Promise<Record<string, readonly string[]>> {
  const { ir } = await scanWorkspace(config)
  return Object.fromEntries(
    ir.symbols
      .map((symbol) => [
        symbol.name,
        [
          ...symbol.effects
            .filter((effect) => effect.propagated !== true)
            .map((effect) => `${effect.id} ${effect.target}`),
          ...symbol.calls.map((call) => `call ${call.target}`),
        ],
      ])
      .filter(([, read]) => (read?.length ?? 0) > 0),
  )
}

describe("scan — what a program asks of Node.js", () => {
  it("records files, the environment, exits, timers, the clock, random values and sockets", async () => {
    await workspace.writeSources({
      "src/a.ts": [
        'import { readFile, writeFile } from "node:fs/promises"',
        'import WebSocket from "ws"',
        "export async function save(p: string) {",
        '  await writeFile(p, "x")',
        "  return readFile(p)",
        "}",
        "export function stop() {",
        '  process.env.STOPPED = "1"',
        "  process.exit(1)",
        "}",
        "export function later() {",
        '  setTimeout(() => save("a"), Math.random() * (Date.now() % 10))',
        "}",
        "export function open() {",
        '  const ws = new WebSocket("wss://example.com")',
        '  ws.send("a")',
        "}",
      ],
    })
    expect(await readOf()).toEqual({
      later: ["time.timer setTimeout", "random Math.random", "time.now Date.now", "call save"],
      open: ["network.ws WebSocket", "network.ws ws.send"],
      save: ["fs.write writeFile", "fs.read readFile"],
      stop: ["env.write process.env.STOPPED", "process.exit process.exit"],
    })
  })

  it.each([
    ["const fs = require('fs')", "fs.promises.readFile(p)", "fs.read fs.promises.readFile"],
    ["const { readFile } = require('fs/promises')", "readFile(p)", "fs.read readFile"],
    ["import * as cp from 'child_process'", "cp.spawnSync(p)", "process.spawn cp.spawnSync"],
    ["import { $ } from 'zx'", "$`rm -r dist`", "process.spawn $"],
    ["import execa from 'execa'", "execa.command(p)", "process.spawn execa.command"],
    ["import { env } from 'node:process'", "env.PORT", "env.read env.PORT"],
    ["", "window.setTimeout(p, 1)", "time.timer window.setTimeout"],
  ])("reads %s and %s", async (header, expression, effect) => {
    await workspace.writeSources({
      "src/a.ts": [header, "export function run(p) {", `  return ${expression}`, "}"],
    })
    expect((await readOf()).run).toEqual([effect])
  })

  it("reads commands run through a $ with its options bound, and none where they are", async () => {
    await workspace.writeSources({
      "src/a.ts": [
        'import { $ } from "zx"',
        "const quiet = $({ quiet: true })",
        "export async function build() {",
        "  await $({ quiet: true })`npm ci`",
        "  await quiet`npm run build`",
        "}",
      ],
    })
    expect(await readOf()).toEqual({
      build: ["process.spawn $", "process.spawn quiet", "call $"],
      quiet: ["call $"],
    })
  })

  it("reads a module required in place, or by a function", async () => {
    await workspace.writeSources({
      "src/a.js": [
        'require("dotenv").config()',
        'const exec = require("util").promisify(require("child_process").exec)',
        'const { promisify } = require("util")',
        'const execFile = promisify(require("child_process").execFile)',
        "function build(p) {",
        '  const cp = require("child_process")',
        '  cp.execSync("ls")',
        "  execFile(p)",
        "  exec(p)",
        "}",
        "module.exports = { build }",
      ],
    })
    expect(await readOf()).toMatchObject({
      "<module>": expect.arrayContaining(["env.write require.config"]),
      build: expect.arrayContaining([
        "process.spawn cp.execSync",
        "process.spawn execFile",
        "process.spawn exec",
      ]),
    })
  })

  it("keeps a file whose patterns take members no name spells", async () => {
    await workspace.writeSources({
      "src/a.ts": [
        "export function f() {",
        '  const { "./foo": y, "": x, "process.env": z } = window',
        "  return [x, y, z, process.env.PORT]",
        "}",
      ],
    })
    expect(await readOf()).toEqual({ f: ["env.read process.env.PORT"] })
  })

  it("reads a function promisify gives back, by its name alone in another module", async () => {
    await workspace.writeSources({
      "src/shell.ts": [
        'import { execFile } from "node:child_process"',
        'import { promisify } from "node:util"',
        "export const run = promisify(execFile)",
        "export async function here() {",
        '  await run("git", ["fetch"])',
        "}",
      ],
      "src/deploy.ts": [
        'import { run } from "./shell"',
        "export async function deploy() {",
        '  await run("git", ["push"])',
        "}",
      ],
    })
    const scanned = await scanWorkspace()
    const spawned = {
      id: "process.spawn",
      derivedBy: "effects-plugin:node:child_process.execFile:git",
    }

    expect(symbolById(scanned, "ts:src/shell.ts#here").effects).toMatchObject([
      { ...spawned, confidence: "high" },
    ])
    expect(symbolById(scanned, "ts:src/deploy.ts#deploy").effects).toMatchObject([
      { ...spawned, confidence: "medium" },
    ])
  })

  it("keeps a variable a config suppresses out of the effects, as it keeps a call out", async () => {
    await workspace.writeSources({
      "src/a.ts": [
        "export const debug = process.env.NODE_ENV !== 'production'",
        "export const port = process.env.PORT",
        "export function wait(run) {",
        "  setTimeout(run, 1)",
        "}",
      ],
    })
    expect(await readOf({ suppress: ["process.env.NODE_ENV", "setTimeout"] })).toEqual({
      port: ["env.read process.env.PORT"],
    })
  })

  it("leaves alone what shares a name with the platform's", async () => {
    await workspace.writeSources({
      "src/a.ts": [
        'import { exec } from "./sql"',
        "const setInterval = every",
        "export function run(process, WebSocket, fs) {",
        '  exec("select 1")',
        "  setInterval(1)",
        "  process.exit(process.env.CODE)",
        "  new WebSocket()",
        '  fs.readFile("a")',
        "}",
      ],
    })
    expect(await readOf()).toEqual({
      run: [
        "call exec",
        "call setInterval",
        "call process.exit",
        "call WebSocket",
        "call fs.readFile",
      ],
    })
  })
})
