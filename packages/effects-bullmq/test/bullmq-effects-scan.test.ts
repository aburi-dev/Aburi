import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { bullmqEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("bullmq-effects")

async function effectsAndCalls(ids: readonly string[]): Promise<Record<string, object>> {
  const ir = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    effects: [bullmqEffectsPlugin],
  })
  return Object.fromEntries(
    ids.map((id) => {
      const symbol = symbolById(ir, id)
      return [
        symbol.name,
        {
          effects: symbol.effects.map(
            (effect) => `${effect.id} ${effect.target} ${effect.derivedBy ?? ""}`,
          ),
          calls: symbol.calls.map((call) => call.target),
        },
      ]
    }),
  )
}

describe("scan — BullMQ", () => {
  it("records the jobs a NestJS service adds through the queues and the flow producer injected into it", async () => {
    await workspace.writeSources({
      "src/emails.service.ts": [
        'import { Injectable } from "@nestjs/common"',
        'import { InjectFlowProducer, InjectQueue } from "@nestjs/bullmq"',
        'import type { FlowProducer, Queue } from "bullmq"',
        "",
        "@Injectable()",
        "export class EmailsService {",
        "  private readonly sent = new Set<string>()",
        "",
        "  constructor(",
        '    @InjectQueue("emails") private readonly emails: Queue,',
        '    @InjectFlowProducer("flows") private readonly flows: FlowProducer,',
        "  ) {}",
        "",
        "  async welcome(to: string) {",
        "    this.sent.add(to)",
        '    await this.emails.add("welcome", { to }, { attempts: 3 })',
        "  }",
        "",
        "  async digest(recipients: string[]) {",
        "    await this.flows.add({",
        '      name: "digest",',
        '      queueName: "digests",',
        '      children: recipients.map((to) => ({ name: "render", queueName: "renders", data: { to } })),',
        "    })",
        "  }",
        "}",
      ],
    })
    expect(
      await effectsAndCalls(
        ["welcome", "digest"].map((method) => `ts:src/emails.service.ts#EmailsService.${method}`),
      ),
    ).toEqual({
      "EmailsService.welcome": {
        effects: ["queue.publish this.emails.add effects-plugin:bullmq:publish:*:welcome"],
        calls: ["this.sent.add"],
      },
      "EmailsService.digest": {
        effects: ["queue.publish this.flows.add effects-plugin:bullmq:publish:digests:digest"],
        calls: ["recipients.map"],
      },
    })
  })

  it("records a queue another module constructs, one the module constructs itself, and the workers that take their jobs", async () => {
    await workspace.writeSources({
      "src/queues.ts": [
        'import { Queue } from "bullmq"',
        "",
        "const connection = { host: process.env.REDIS_HOST }",
        "",
        'export const reports = new Queue("reports", { connection })',
      ],
      "src/reports.ts": [
        'import { Queue } from "bullmq"',
        'import { reports } from "./queues"',
        "",
        'const audit = new Queue("audit")',
        "",
        "export async function requestReport(id: string) {",
        `  await reports.add(\`report-\${id}\`, { id })`,
        '  await audit.addBulk([{ name: "requested", data: { id } }])',
        "}",
        "",
        "export function nightly() {",
        '  return reports.upsertJobScheduler("nightly", { pattern: "0 2 * * *" }, { data: {} })',
        "}",
      ],
      "src/report.worker.ts": [
        'import { Worker } from "bullmq"',
        'import { render } from "./render"',
        "",
        "export function startReportWorker() {",
        '  return new Worker("reports", async (job) => render(job.data), { concurrency: 4 })',
        "}",
        "",
        "export class AuditWorker extends Worker {",
        "  constructor() {",
        `    super("audit", \`\${__dirname}/audit.processor.js\`)`,
        "  }",
        "}",
        "",
        "export async function drainByHand(token: string) {",
        '  const worker = new Worker("audit", null, { autorun: false })',
        "  return worker.getNextJob(token)",
        "}",
      ],
      "src/render.ts": ["export function render(data: unknown) {", "  return String(data)", "}"],
    })
    expect(
      await effectsAndCalls([
        "ts:src/reports.ts#requestReport",
        "ts:src/reports.ts#nightly",
        "ts:src/report.worker.ts#startReportWorker",
        "ts:src/report.worker.ts#AuditWorker.constructor",
        "ts:src/report.worker.ts#drainByHand",
      ]),
    ).toEqual({
      requestReport: {
        effects: [
          "queue.publish reports.add effects-plugin:bullmq:publish:*:report-*",
          "queue.publish audit.addBulk effects-plugin:bullmq:publish:*:*",
        ],
        calls: [],
      },
      nightly: {
        effects: [
          "queue.publish reports.upsertJobScheduler effects-plugin:bullmq:publish:*:nightly",
        ],
        calls: [],
      },
      startReportWorker: {
        effects: ["queue.consume Worker effects-plugin:bullmq:consume:reports"],
        calls: ["render"],
      },
      "AuditWorker.constructor": {
        effects: ["queue.consume super effects-plugin:bullmq:consume:audit"],
        calls: [],
      },
      drainByHand: {
        effects: ["queue.consume worker.getNextJob effects-plugin:bullmq:consume:*"],
        calls: ["Worker"],
      },
    })
  })
})
