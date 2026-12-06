import { Writable } from "node:stream"
import { format as logformFormat } from "logform"
import { describe, expect, it } from "vitest"
import winston from "winston"
import Transport from "winston-transport"
import { WINSTON_LIBRARY, type WinstonRole } from "../src/index"

/** The public methods an object has, on itself and up its prototype chain to `stop`. */
function methodsOf(value: object, stop: object | null = Object.prototype): string[] {
  const names = new Set<string>()
  for (let at: object | null = value; at !== null && at !== stop; ) {
    for (const name of Object.getOwnPropertyNames(at)) {
      if (name === "constructor" || name.startsWith("_")) continue
      if (typeof Object.getOwnPropertyDescriptor(at, name)?.value === "function") names.add(name)
    }
    at = Object.getPrototypeOf(at)
  }
  return [...names]
}

function holdsMethods(member: unknown): member is object {
  return (
    typeof member === "object" &&
    member !== null &&
    !Array.isArray(member) &&
    methodsOf(member).length > 0
  )
}

/** The functions an object holds, and the objects of functions, by their names. */
function functionsAndObjectsOf(value: object): string[] {
  return Object.entries(value)
    .filter(
      ([name, member]) =>
        !name.startsWith("_") && (typeof member === "function" || holdsMethods(member)),
    )
    .map(([name]) => name)
}

function unlisted(names: readonly string[], role: WinstonRole): string[] {
  return names.filter((name) => !Object.hasOwn(WINSTON_LIBRARY.members[role], name))
}

const sink = new winston.transports.Stream({
  stream: new Writable({ write: (_chunk, _encoding, done) => done() }),
})
const logger = winston.createLogger({ levels: winston.config.npm.levels, transports: [sink] })
const pastTheStream: object | null = Object.getPrototypeOf(winston.Logger.prototype)
// winston-transport's types leave out the legacy transport its module exports beside its own.
const legacyTransport: object = Reflect.get(
  Reflect.get(Transport, "LegacyTransportStream"),
  "prototype",
)

describe("WINSTON_LIBRARY", () => {
  it("lists every method a winston logger and its child have, past the stream's", () => {
    const methods = [logger, logger.child({ module: "m" })].flatMap((made) =>
      methodsOf(made, pastTheStream),
    )
    expect(unlisted(methods, "logger")).toEqual([])
  })

  it("lists every object of functions a winston logger holds", () => {
    expect(unlisted(functionsAndObjectsOf(logger), "logger")).toEqual([])
  })

  it.each(Object.entries(winston.config).filter(([name]) => name !== "addColors"))(
    "lists each level of winston's %s levels and its is…Enabled on a logger, and on one its name places",
    (_name, levels) => {
      const leveled = winston.createLogger({ levels: levels.levels, transports: [sink] })
      const methods = methodsOf(leveled, pastTheStream).filter(
        (name) => !methodsOf(logger, pastTheStream).includes(name),
      )
      const named = [...Object.keys(levels.levels), ...methods]
      expect(unlisted(named, "logger")).toEqual([])
      expect(unlisted(named, "leveled")).toEqual([])
    },
  )

  it("lists every function, and every object of functions, winston's module holds", () => {
    expect(unlisted(functionsAndObjectsOf(winston), "winston")).toEqual([])
  })

  it("lists no member by name that a winston logger lacks", () => {
    const syslog = winston.createLogger({
      levels: winston.config.syslog.levels,
      transports: [sink],
    })
    const cli = winston.createLogger({ levels: winston.config.cli.levels, transports: [sink] })
    const members = new Set([logger, syslog, cli].flatMap((made) => methodsOf(made, pastTheStream)))
    expect(
      Object.keys(WINSTON_LIBRARY.members.leveled).filter((name) => !members.has(name)),
    ).toEqual([])
  })

  it("lists every method of a container, a profiler and the exception and rejection handlers", () => {
    expect(unlisted(methodsOf(new winston.Container()), "container")).toEqual([])
    expect(unlisted([...methodsOf(logger.startTimer()), "logger"], "profiler")).toEqual([])
    expect(
      unlisted([...methodsOf(logger.exceptions), ...methodsOf(logger.rejections)], "handler"),
    ).toEqual([])
  })

  it("lists every format logform makes, and every method of each", () => {
    const formats = Object.getOwnPropertyNames(logformFormat).filter(
      (name) => typeof Reflect.get(logformFormat, name) === "function",
    )
    const made: object[] = formats.map((name) =>
      Reflect.apply(Reflect.get(logformFormat, name), logformFormat, []),
    )
    const held = made.flatMap((format) => Object.values(format).filter(holdsMethods))
    expect(unlisted([...formats, "format", "levels"], "format")).toEqual([])
    expect(
      unlisted(
        [...made, ...held].flatMap((format) => [
          ...methodsOf(format),
          ...functionsAndObjectsOf(format),
        ]),
        "format",
      ),
    ).toEqual([])
    expect(winston.format).toBe(logformFormat)
  })

  it("lists every transport winston has, and every method each has past the stream's", () => {
    const writable: object | null = Object.getPrototypeOf(Transport.prototype)
    const transports = Object.values(winston.transports).map((made) => made.prototype)
    expect(unlisted(Object.keys(winston.transports), "transports")).toEqual([])
    expect(
      unlisted(
        [Transport.prototype, legacyTransport, ...transports].flatMap((proto) =>
          methodsOf(proto, writable),
        ),
        "transport",
      ),
    ).toEqual([])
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
    expect(WINSTON_LIBRARY.named(name)).toBe(role)
  })

  it.each([
    ["winston", "winston"],
    ["winston/lib/winston/transports", "winston"],
    ["logform", "format"],
    ["winston-transport", "transport"],
    ["winston-daily-rotate-file", "transport"],
    ["nest-winston", "nestWinston"],
    ["winston-loki", null],
    ["./winston", null],
  ])("reads the module %s as %s", (source, role) => {
    expect(WINSTON_LIBRARY.module(source)).toBe(role)
  })
})
