import { EventEmitter } from "node:events"
import { methodsOf } from "@aburi/test-support"
import pino from "pino"
import { describe, expect, it } from "vitest"
import { PINO_LIBRARY } from "../src/index"

const logger = pino({ level: "silent" })

function unlisted(names: readonly string[], role: keyof typeof PINO_LIBRARY.members): string[] {
  return names.filter((name) => !Object.hasOwn(PINO_LIBRARY.members[role], name))
}

describe("PINO_LIBRARY", () => {
  it("lists every method a pino logger and its child have, past the EventEmitter's", () => {
    const methods = [logger, logger.child({ module: "m" })].flatMap((made) =>
      methodsOf(made, EventEmitter.prototype),
    )
    expect(unlisted(methods, "pino")).toEqual([])
  })

  it("lists every function, and every object of functions, on pino's function", () => {
    const exported = Object.entries(pino).filter(
      ([, value]) =>
        typeof value === "function" ||
        (typeof value === "object" && value !== null && methodsOf(value).length > 0),
    )
    expect(
      unlisted(
        exported.map(([name]) => name),
        "pino",
      ),
    ).toEqual([])
  })

  it("reads a logger placed by its name through each of pino's levels", () => {
    expect(unlisted([...Object.keys(pino.levels.values), "silent"], "leveled")).toEqual([])
  })

  it("lists no method by name that a pino logger lacks", () => {
    const methods = new Set(methodsOf(logger, EventEmitter.prototype))
    expect(Object.keys(PINO_LIBRARY.members.leveled).filter((name) => !methods.has(name))).toEqual(
      [],
    )
  })

  it.each([
    ["logger", "leveled"],
    ["log", "leveled"],
    ["auditLogger", "leveled"],
    ["requestLog", "leveled"],
    ["logs", null],
    ["catalog", null],
    ["loggerFactory", null],
  ])("reads the name %s as %s", (name, role) => {
    expect(PINO_LIBRARY.named(name)).toBe(role)
  })

  it.each([
    ["pino", "pino"],
    ["pino/browser", "pino"],
    ["pino-http", "pinoHttp"],
    ["nestjs-pino", "nestjsPino"],
    ["pino-pretty", null],
    ["./pino", null],
  ])("reads the module %s as %s", (source, role) => {
    expect(PINO_LIBRARY.module(source)).toBe(role)
  })
})
