import { spelledArgument, spelledMember, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { BullmqRole } from "./classes"

interface Publish {
  readonly effectId: "queue.publish"
  /** The most arguments the call takes: a call with more is `medium`. */
  readonly maxArguments: number
  /** The queue and the job the call adds, `*` for a name it does not spell. */
  readonly names: (call: CallCandidate) => readonly [queue: string, job: string]
}

interface Consume {
  readonly effectId: "queue.consume"
  /** The most arguments the call takes: a call with more is `medium`. */
  readonly maxArguments: number
  /** The queue the call takes jobs from, `*` where it does not spell it. */
  readonly names: (call: CallCandidate) => readonly [queue: string]
}

/** What a call does to a queue. */
export type QueueEffect = Publish | Consume

const publish = (maxArguments: number, names: Publish["names"]): Publish => ({
  effectId: "queue.publish",
  maxArguments,
  names,
})

const consume = (maxArguments: number, names: Consume["names"]): Consume => ({
  effectId: "queue.consume",
  maxArguments,
  names,
})

const NO_NAMED_JOB: Publish["names"] = () => [UNSPELLED, UNSPELLED]

const NO_NAMED_QUEUE: Consume["names"] = () => [UNSPELLED]

export const METHODS: Readonly<Record<BullmqRole, ReadonlyMap<string, QueueEffect>>> = {
  queue: new Map([
    ["add", publish(3, (call) => [UNSPELLED, argument(call, 0)])],
    ["addBulk", publish(1, NO_NAMED_JOB)],
    ["upsertJobScheduler", publish(3, (call) => [UNSPELLED, scheduledJob(call)])],
  ]),
  flow: new Map([
    ["add", publish(2, (call) => [member(call, 0, "queueName"), member(call, 0, "name")])],
    ["addBulk", publish(1, NO_NAMED_JOB)],
  ]),
  worker: new Map([["getNextJob", consume(2, NO_NAMED_QUEUE)]]),
}

/**
 * `new Worker(name, processor, opts, …)`, its fourth argument BullMQ 5's connection class or
 * BullMQ 6's backend factory, and a subclass's `super(…)` with the same arguments.
 */
export const WORKER_CONSTRUCTOR: QueueEffect = consume(4, (call) => [argument(call, 0)])

/** A worker built without one is driven by hand, through `getNextJob`. */
export function hasProcessor(call: Pick<CallCandidate, "argumentCount" | "literalArgs">): boolean {
  const processor = call.literalArgs[1] ?? null
  return call.argumentCount > 1 && processor !== "null" && processor !== "undefined"
}

function argument(call: CallCandidate, index: number): string {
  return spelledArgument(call, index) ?? UNSPELLED
}

function member(call: CallCandidate, index: number, key: string): string {
  return spelledMember(call, index, key) ?? UNSPELLED
}

// BullMQ names the jobs a scheduler adds after the scheduler where its template names none.
function scheduledJob(call: CallCandidate): string {
  if (call.argumentCount < 3) return argument(call, 0)
  const template = call.objectArgs?.[2] ?? null
  if (template === null) return UNSPELLED
  return Object.hasOwn(template, "name") ? member(call, 2, "name") : argument(call, 0)
}
