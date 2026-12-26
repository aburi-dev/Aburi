import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { callTargetsOf, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { winstonEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("winston-drops")

async function callsOf(ids: readonly string[]): Promise<Record<string, string[]>> {
  const result = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [winstonEffectsPlugin],
  })
  return callTargetsOf(result, ids)
}

describe("scan — winston", () => {
  it("drops what winston, its loggers, formats, transports and profilers do, and keeps the cache beside them", async () => {
    await workspace.writeSources({
      "src/lib/logger.ts": [
        'import winston from "winston"',
        "",
        "export const logger = winston.createLogger({",
        "  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),",
        "  transports: [new winston.transports.Console()],",
        "})",
      ],
      "src/cache.ts": [
        'import winston from "winston"',
        'import { format } from "logform"',
        'import { logger } from "./lib/logger"',
        "",
        "export class Cache {",
        "  private readonly cache = new Set<string>()",
        "",
        "  warm(key: string) {",
        "    const timer = logger.startTimer()",
        "    this.cache.add(key)",
        '    logger.info("warmed", { key })',
        '    winston.loggers.get("audit").warn(key)',
        '    timer.done({ message: "warm" })',
        "  }",
        "",
        "  trace() {",
        "    logger.add(new winston.transports.File({ filename: 'cache.log', format: format.combine(format.json()) }))",
        "  }",
        "}",
      ],
    })

    expect(
      await callsOf([
        "ts:src/lib/logger.ts#logger",
        "ts:src/cache.ts#Cache.warm",
        "ts:src/cache.ts#Cache.trace",
      ]),
    ).toEqual({ logger: [], "Cache.warm": ["this.cache.add"], "Cache.trace": [] })
  })

  it("drops what a NestJS service sends through winston's Logger and nest-winston's, and keeps NestJS's LoggerService", async () => {
    await workspace.writeSources({
      "src/orders.service.ts": [
        'import { Inject, Injectable, LoggerService } from "@nestjs/common"',
        'import { WINSTON_MODULE_NEST_PROVIDER, WINSTON_MODULE_PROVIDER, WinstonLogger } from "nest-winston"',
        'import { Logger } from "winston"',
        "",
        "@Injectable()",
        "export class OrdersService {",
        "  constructor(",
        "    @Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger,",
        "    @Inject(WINSTON_MODULE_NEST_PROVIDER) private readonly nest: LoggerService,",
        "    private readonly winstonLogger: WinstonLogger,",
        "  ) {}",
        "",
        "  place(id: string) {",
        '    this.logger.info("placing", { id })',
        '    this.logger.child({ id }).debug("placed")',
        '    this.winstonLogger.log("placed")',
        '    this.nest.log("placed")',
        "  }",
        "}",
      ],
    })

    expect(await callsOf(["ts:src/orders.service.ts#OrdersService.place"])).toEqual({
      "OrdersService.place": ["this.nest.log"],
    })
  })

  it("drops what a logger a function of the workspace promises does", async () => {
    await workspace.writeSources({
      "src/make.ts": ["export async function make() {}"],
      "src/a.ts": [
        'import winston from "winston"',
        'import { make } from "./make"',
        "",
        "export async function run() {",
        "  const logger = await make()",
        '  logger.info("done")',
        "}",
      ],
    })
    expect(await callsOf(["ts:src/a.ts#run"])).toEqual({ run: ["make"] })
  })
})
