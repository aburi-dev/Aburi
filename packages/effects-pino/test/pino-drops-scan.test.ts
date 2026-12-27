import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { callTargetsOf, useScratchWorkspace } from "@aburi/test-support"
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
  return callTargetsOf(result, ids)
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

  it("keeps the workspace's logger wrapper, its namespace, another package's logger and a logger in a file that reaches no pino", async () => {
    await workspace.writeSources({
      "src/logging.ts": [
        'import pino from "pino"',
        "",
        "const base = pino()",
        "",
        "class AppLogger {",
        "  error(message: string) {",
        "    base.error(message)",
        '    return fetch("/alerts")',
        "  }",
        "}",
        "",
        "export const logger = new AppLogger()",
        "",
        "export function warn(message: string) {",
        '  return fetch("/alerts", { method: "POST", body: message })',
        "}",
      ],
      "src/orders.ts": [
        'import * as log from "./logging"',
        'import { logger } from "./logging"',
        "",
        "export function wrapped() {",
        '  logger.error("declined")',
        "}",
        "",
        "export function namespaced() {",
        '  log.warn("slow")',
        "}",
      ],
      "src/functions.ts": [
        'import { logger } from "firebase-functions"',
        'import pino from "pino"',
        "",
        "export const audit = pino()",
        "",
        "export function onOrder() {",
        '  logger.info("received")',
        "}",
      ],
      "src/audit.ts": [
        'import pino from "pino"',
        "",
        "const AuditLogger = withAudit(pino)",
        "const logger = new AuditLogger()",
        "",
        "export function audited() {",
        '  logger.info("done")',
        "}",
      ],
      "src/report.ts": [
        "export function report(logger: { info(message: string): void }, log: string[]) {",
        '  logger.info("done")',
        '  log.push("done")',
        "}",
      ],
    })

    expect(
      await callsOf([
        "ts:src/logging.ts#AppLogger.error",
        "ts:src/audit.ts#audited",
        "ts:src/orders.ts#wrapped",
        "ts:src/orders.ts#namespaced",
        "ts:src/functions.ts#onOrder",
        "ts:src/report.ts#report",
      ]),
    ).toEqual({
      "AppLogger.error": ["fetch"],
      audited: ["logger.info"],
      wrapped: ["logger.error"],
      namespaced: ["log.warn"],
      onOrder: ["logger.info"],
      report: ["logger.info", "log.push"],
    })
  })

  it("drops what a logger a function of the workspace promises does", async () => {
    await workspace.writeSources({
      "src/make.ts": ["export async function make() {}"],
      "src/a.ts": [
        'import pino from "pino"',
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
