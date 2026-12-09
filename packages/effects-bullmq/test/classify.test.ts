import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, PackageReference } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyBullmqCall } from "../src/index"

const CLASSES = importEdge({ source: "bullmq", symbols: ["Queue", "FlowProducer", "Worker"] })
const PRO = importEdge({
  source: "@taskforcesh/bullmq-pro",
  symbols: ["QueuePro", "FlowProducerPro", "WorkerPro"],
})
const NAMESPACE = importEdge({ source: "bullmq", symbols: "*", namespaceBinding: "bullmq" })
const DEFAULT = importEdge({ source: "bullmq", symbols: ["default as bull"] })
/** `export { Queue } from "bullmq"` in a workspace barrel, as the scan follows it. */
const BARREL = importEdge({
  source: "./queues",
  symbols: ["Queue"],
  origins: new Map([["Queue", "bullmq"]]),
})
const BEE = importEdge({ source: "bee-queue", symbols: ["Queue"] })

type QueueEffectId = "queue.publish" | "queue.consume"

const bullmq = (imported: string): PackageReference => ({
  written: imported,
  source: "bullmq",
  imported,
})

/** `import { emails } from "./queues"`, where `./queues` declares `emails` with `type`. */
const importedQueue = (type: PackageReference): ImportEdge =>
  importEdge({ source: "./queues", symbols: ["emails"], values: new Map([["emails", { type }]]) })

const classify = (call: CallCandidate, imports: readonly ImportEdge[] = [CLASSES]) =>
  classifyBullmqCall(call, makeCtx({ imports: [...imports] }))

const typed = (
  target: string,
  receiverType: string,
  overrides: Partial<CallCandidate> = {},
): CallCandidate => makeCall({ target, receiverType, ...overrides })

const constructed = (target: string, overrides: Partial<CallCandidate> = {}): CallCandidate =>
  makeCall({ target, inNew: true, ...overrides })

describe("classifyBullmqCall — the calls that add jobs and the workers that take them", () => {
  it.each<[string, CallCandidate, readonly ImportEdge[], QueueEffectId, string]>([
    [
      "a queue's add, naming the job",
      typed("this.emails.add", "Queue", { argumentCount: 2, literalArgs: ["welcome", null] }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:welcome",
    ],
    [
      "a job name a template spells",
      typed("queue.add", "Queue", {
        argumentCount: 2,
        literalArgs: [null, null],
        templateArgs: [["report-", ""], null],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:report-*",
    ],
    [
      "a job name held in a variable",
      typed("queue.add", "Queue", { argumentCount: 2, literalArgs: [null, null] }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a queue's addBulk",
      typed("queue.addBulk", "Queue", { argumentCount: 1, literalArgs: [null] }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a job scheduler whose template names the job",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 3,
        literalArgs: ["nightly", null, null],
        objectArgs: [null, { every: "86400000" }, { name: "digest", data: null }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:digest",
    ],
    [
      "a job scheduler whose template names none, whose jobs take the scheduler's name",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 3,
        literalArgs: ["nightly", null, null],
        objectArgs: [null, { pattern: "0 0 * * *" }, { data: null }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:nightly",
    ],
    [
      "a job scheduler whose template's name a template spells",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 3,
        literalArgs: ["nightly", null, null],
        objectArgs: [null, { every: "1000" }, { name: null }],
        objectTemplateArgs: [null, null, { name: ["job-", ""] }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:job-*",
    ],
    [
      "a job scheduler whose template names its job with a variable, not the scheduler's name",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 3,
        literalArgs: ["nightly", null, null],
        objectArgs: [null, { every: "1000" }, { name: null }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a job scheduler with no template",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 2,
        literalArgs: ["nightly", null],
        objectArgs: [null, { every: "1000" }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:nightly",
    ],
    [
      "a job scheduler whose template is not an object literal",
      typed("queue.upsertJobScheduler", "Queue", {
        argumentCount: 3,
        literalArgs: ["nightly", null, null],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a flow, naming its queue and its root job",
      typed("this.flows.add", "FlowProducer", {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ name: "renovate", queueName: "renovations", data: null, children: null }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:renovations:renovate",
    ],
    [
      "a flow whose root job's name a template spells",
      typed("flows.add", "FlowProducer", {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ name: null, queueName: "digests" }],
        objectTemplateArgs: [{ name: ["digest-", ""] }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:digests:digest-*",
    ],
    [
      "a flow whose names are not literals",
      typed("flows.add", "FlowProducer", {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ name: null, queueName: null }],
      }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a flow built elsewhere",
      typed("flows.add", "FlowProducer", { argumentCount: 1, literalArgs: [null] }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a flow producer's addBulk",
      typed("flows.addBulk", "FlowProducer", { argumentCount: 1, literalArgs: [null] }),
      [CLASSES],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:*",
    ],
    [
      "a worker built with a processor, naming its queue",
      constructed("Worker", { argumentCount: 3, literalArgs: ["emails", null, null] }),
      [CLASSES],
      "queue.consume",
      "effects-plugin:bullmq:consume:emails",
    ],
    [
      "a sandboxed worker, its processor a file",
      constructed("Worker", { argumentCount: 2, literalArgs: ["emails", "./processor.js"] }),
      [CLASSES],
      "queue.consume",
      "effects-plugin:bullmq:consume:emails",
    ],
    [
      "a worker read off a namespace import",
      constructed("bullmq.Worker", { argumentCount: 2, literalArgs: [null, null] }),
      [NAMESPACE],
      "queue.consume",
      "effects-plugin:bullmq:consume:*",
    ],
    [
      "the super call of a class that extends Worker",
      makeCall({
        target: "super",
        receiverType: "Worker",
        argumentCount: 2,
        literalArgs: ["emails", null],
      }),
      [CLASSES],
      "queue.consume",
      "effects-plugin:bullmq:consume:emails",
    ],
    [
      "a job a worker driven by hand takes",
      typed("worker.getNextJob", "Worker", { argumentCount: 1, literalArgs: [null] }),
      [CLASSES],
      "queue.consume",
      "effects-plugin:bullmq:consume:*",
    ],
    [
      "BullMQ Pro's queue",
      typed("queue.add", "QueuePro", { argumentCount: 2, literalArgs: ["sync", null] }),
      [PRO],
      "queue.publish",
      "effects-plugin:bullmq:publish:*:sync",
    ],
    [
      "BullMQ Pro's flow producer",
      typed("flows.add", "FlowProducerPro", {
        argumentCount: 1,
        literalArgs: [null],
        objectArgs: [{ name: "sync", queueName: "syncs" }],
      }),
      [PRO],
      "queue.publish",
      "effects-plugin:bullmq:publish:syncs:sync",
    ],
    [
      "BullMQ Pro's worker",
      constructed("WorkerPro", { argumentCount: 2, literalArgs: ["sync", null] }),
      [PRO],
      "queue.consume",
      "effects-plugin:bullmq:consume:sync",
    ],
  ])("%s", (_label, call, imports, effectId, derivedBy) => {
    expect(classify(call, imports)).toEqual({ effectId, confidence: "high", derivedBy })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a type read off a namespace import", typed("queue.add", "bullmq.Queue"), [NAMESPACE]],
    ["a type read off CommonJS's module object", typed("queue.add", "bull.Queue"), [DEFAULT]],
    ["a type a workspace barrel re-exports", typed("queue.add", "Queue"), [BARREL]],
    [
      "a workspace class that inherits add from Queue",
      typed("this.add", "EmailQueue", { inheritedFrom: bullmq("Queue") }),
      [],
    ],
    [
      "a queue another module constructs",
      makeCall({ target: "emails.add", importedReceiver: true }),
      [importedQueue(bullmq("Queue"))],
    ],
    [
      "a queue another module declares with BullMQ's type",
      makeCall({ target: "emails.addBulk", importedReceiver: true }),
      [importedQueue({ written: "bullmq.Queue", source: "bullmq", imported: "*" })],
    ],
  ])("places the receiver through %s", (_label, call, imports) => {
    expect(classify(call, imports)).toMatchObject({ effectId: "queue.publish" })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a type another library exports", typed("queue.add", "Queue"), [BEE]],
    ["a type no import binds", typed("queue.add", "Queue"), []],
    ["a type the file declares itself", typed("this.pending.add", "Set"), [CLASSES]],
    ["a workspace class that declares add itself", typed("this.add", "EmailQueue"), [CLASSES]],
    [
      "a receiver named after a queue alone",
      makeCall({ target: "emailQueue.add", argumentCount: 2, literalArgs: ["welcome", null] }),
      [CLASSES],
    ],
    [
      "a receiver a workspace function gives back",
      makeCall({ target: "queue.add", receiverCall: { target: "queueFor", line: 1 } }),
      [CLASSES],
    ],
    [
      "a workspace class that inherits add from another library's Queue",
      typed("this.add", "EmailQueue", {
        inheritedFrom: { written: "Queue", source: "bee-queue", imported: "Queue" },
      }),
      [],
    ],
    [
      "an imported name that holds another library's queue",
      makeCall({ target: "emails.add", importedReceiver: true }),
      [importedQueue({ written: "Queue", source: "bee-queue", imported: "Queue" })],
    ],
    [
      "a member of an imported queue",
      makeCall({ target: "emails.opts.add", importedReceiver: true }),
      [importedQueue(bullmq("Queue"))],
    ],
    ["what a queue does besides adding jobs", typed("queue.getJobs", "Queue"), [CLASSES]],
    ["a flow read back", typed("flows.getFlow", "FlowProducer"), [CLASSES]],
    ["a worker started by hand", typed("worker.run", "Worker"), [CLASSES]],
    [
      "a worker built without a processor",
      constructed("Worker", { argumentCount: 1, literalArgs: ["emails"] }),
      [CLASSES],
    ],
    [
      "a worker built with null for its processor",
      constructed("Worker", { argumentCount: 3, literalArgs: ["emails", "null", null] }),
      [CLASSES],
    ],
    [
      "a worker built with undefined for its processor",
      constructed("Worker", { argumentCount: 2, literalArgs: ["emails", "undefined"] }),
      [CLASSES],
    ],
    [
      "a queue constructed",
      constructed("Queue", { argumentCount: 1, literalArgs: ["emails"] }),
      [CLASSES],
    ],
    [
      "a class named Worker a scope inside the module declares",
      constructed("Worker", { argumentCount: 2, literalArgs: ["emails", null], localHead: true }),
      [CLASSES],
    ],
    [
      "a Worker another library exports",
      constructed("Worker", { argumentCount: 2, literalArgs: ["emails", null] }),
      [importEdge({ source: "node:worker_threads", symbols: ["Worker"] })],
    ],
    [
      "the super call of a class that extends another library's Worker",
      makeCall({ target: "super", receiverType: "Worker", argumentCount: 2 }),
      [importEdge({ source: "node:worker_threads", symbols: ["Worker"] })],
    ],
    [
      "the super call of a worker subclass that passes no processor",
      makeCall({
        target: "super",
        receiverType: "Worker",
        argumentCount: 1,
        literalArgs: ["emails"],
      }),
      [CLASSES],
    ],
    [
      "the super call of a worker subclass that passes null for its processor",
      makeCall({
        target: "super",
        receiverType: "Worker",
        argumentCount: 2,
        literalArgs: ["emails", "null"],
      }),
      [CLASSES],
    ],
    [
      "the super call of a class that extends Queue",
      makeCall({ target: "super", receiverType: "Queue", argumentCount: 2 }),
      [CLASSES],
    ],
    ["a call of a name alone", makeCall({ target: "add", argumentCount: 2 }), [CLASSES]],
  ])("leaves alone %s", (_label, call, imports) => {
    expect(classify(call, imports)).toBeNull()
  })

  const passing = (argumentCount: number) => ({ argumentCount, literalArgs: ["emails", null] })

  it.each<[string, "high" | "medium", CallCandidate]>([
    [
      "a queue's add with the 3 arguments it takes",
      "high",
      typed("queue.add", "Queue", passing(3)),
    ],
    ["a queue's add with 4", "medium", typed("queue.add", "Queue", passing(4))],
    ["a queue's addBulk with the 1 it takes", "high", typed("queue.addBulk", "Queue", passing(1))],
    ["a queue's addBulk with 2", "medium", typed("queue.addBulk", "Queue", passing(2))],
    [
      "a job scheduler with the 3 it takes",
      "high",
      typed("queue.upsertJobScheduler", "Queue", passing(3)),
    ],
    ["a job scheduler with 4", "medium", typed("queue.upsertJobScheduler", "Queue", passing(4))],
    ["a flow's add with the 2 it takes", "high", typed("flows.add", "FlowProducer", passing(2))],
    ["a flow's add with 3", "medium", typed("flows.add", "FlowProducer", passing(3))],
    [
      "a flow's addBulk with the 1 it takes",
      "high",
      typed("flows.addBulk", "FlowProducer", passing(1)),
    ],
    ["a flow's addBulk with 2", "medium", typed("flows.addBulk", "FlowProducer", passing(2))],
    ["a worker built with the 4 it takes", "high", constructed("Worker", passing(4))],
    ["a worker built with 5", "medium", constructed("Worker", passing(5))],
    [
      "a worker subclass's super call with the 4 it takes",
      "high",
      makeCall({ target: "super", receiverType: "Worker", ...passing(4) }),
    ],
    [
      "a worker subclass's super call with 5",
      "medium",
      makeCall({ target: "super", receiverType: "Worker", ...passing(5) }),
    ],
    ["a getNextJob with the 2 it takes", "high", typed("worker.getNextJob", "Worker", passing(2))],
    ["a getNextJob with 3", "medium", typed("worker.getNextJob", "Worker", passing(3))],
    [
      "a queue picked by a computed member",
      "medium",
      typed("queues.add", "Queue", { argumentCount: 2, dynamicReceiver: true }),
    ],
  ])("gives %s %s", (_label, confidence, call) => {
    expect(classify(call)).toMatchObject({ confidence })
  })
})
