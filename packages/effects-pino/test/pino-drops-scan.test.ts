import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import type { Config } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { pinoEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("pino-drops")

async function callsOf(
  ids: readonly string[],
  config: Config = {},
): Promise<Record<string, string[]>> {
  const result = await scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin], effects: [pinoEffectsPlugin] },
    config,
  )
  return Object.fromEntries(
    ids.map((id) => {
      const symbol = symbolById(result, id)
      return [id.slice(id.indexOf("#") + 1), symbol.calls.map((call) => call.target)]
    }),
  )
}

describe("scan — pino", () => {
  it("drops what a logger made in another module, its children and pino itself do, and keeps what config.keep names", async () => {
    await workspace.writeSources({
      "src/lib/logger.ts": [
        'import pino from "pino"',
        "",
        'export const logger = pino({ level: "info" })',
      ],
      "src/billing.ts": [
        'import pino from "pino"',
        'import { logger } from "./lib/logger"',
        'import { charge } from "./payments"',
        "",
        'const log = logger.child({ module: "billing" })',
        "",
        "export function bill(id: string) {",
        '  logger.info({ id }, "billing")',
        '  log.warn("slow")',
        '  logger.audit("billed")',
        "  charge(id)",
        "}",
        "",
        "export function rotate() {",
        '  pino().child({ job: "rotate" }).info("rotating")',
        "  pino.destination(1).flushSync()",
        "}",
      ],
      "src/payments.ts": ["export function charge(id: string) {}"],
    })

    expect(
      await callsOf(
        ["ts:src/lib/logger.ts#logger", "ts:src/billing.ts#bill", "ts:src/billing.ts#rotate"],
        {
          keep: ["logger.audit"],
        },
      ),
    ).toEqual({ logger: [], bill: ["logger.audit", "charge"], rotate: [] })
  })

  it("drops what a NestJS service sends through nestjs-pino's logger, and keeps NestJS's own logger and the workspace's wrapper", async () => {
    await workspace.writeSources({
      "src/app-logger.ts": [
        'import { PinoLogger } from "nestjs-pino"',
        "",
        "export class AppLogger extends PinoLogger {",
        "  audit(message: string) {",
        "    this.info({ audit: true }, message)",
        "  }",
        "}",
      ],
      "src/orders.service.ts": [
        'import { Injectable, Logger } from "@nestjs/common"',
        'import { PinoLogger } from "nestjs-pino"',
        'import { AppLogger } from "./app-logger"',
        "",
        "@Injectable()",
        "export class OrdersService {",
        "  constructor(",
        "    private readonly logger: PinoLogger,",
        "    private readonly audits: AppLogger,",
        "    private readonly nest: Logger,",
        "  ) {}",
        "",
        "  place(id: string) {",
        '    this.logger.info({ id }, "placing")',
        "    this.logger.assign({ id })",
        '    this.logger.logger.child({ id }).debug("placed")',
        "    this.audits.audit(id)",
        '    this.audits.warn("slow")',
        '    this.nest.log("placed")',
        "  }",
        "}",
      ],
    })

    expect(
      await callsOf([
        "ts:src/app-logger.ts#AppLogger.audit",
        "ts:src/orders.service.ts#OrdersService.place",
      ]),
    ).toEqual({
      "AppLogger.audit": [],
      "OrdersService.place": ["this.audits.audit", "this.nest.log"],
    })
  })

  it("leaves a logger alone in a file that reaches no pino", async () => {
    await workspace.writeSources({
      "src/report.ts": [
        "export function report(logger: { info(message: string): void }, log: string[]) {",
        '  logger.info("done")',
        '  log.push("done")',
        "}",
      ],
    })

    expect(await callsOf(["ts:src/report.ts#report"])).toEqual({
      report: ["logger.info", "log.push"],
    })
  })
})
