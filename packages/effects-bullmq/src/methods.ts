import { capSpelling, spelledArgument, UNSPELLED } from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"
import type { BullmqRole } from "./classes"

export type QueueEffectId = "queue.publish" | "queue.consume"

/** What a call does to a queue. */
export interface QueueEffect {
  readonly effectId: QueueEffectId
  /** The most arguments the call takes: a call with more is `medium`. */
  readonly maxArguments: number
  /**
   * The names the call spells, `*` where it spells none: the queue, then the job, for a call that
   * adds one.
   */
  readonly names: (call: CallCandidate) => readonly string[]
}

const publish = (maxArguments: number, names: QueueEffect["names"]): QueueEffect => ({
  effectId: "queue.publish",
  maxArguments,
  names,
})

const consume = (maxArguments: number, names: QueueEffect["names"]): QueueEffect => ({
  effectId: "queue.consume",
  maxArguments,
  names,
})

const unspelled = (count: number) => (): readonly string[] => Array(count).fill(UNSPELLED)

export const QUEUE_METHODS: ReadonlyMap<string, QueueEffect> = new Map([
  ["add", publish(3, (call) => [UNSPELLED, argument(call, 0)])],
  ["addBulk", publish(1, unspelled(2))],
  ["upsertJobScheduler", publish(3, (call) => [UNSPELLED, scheduledJob(call)])],
])

export const FLOW_PRODUCER_METHODS: ReadonlyMap<string, QueueEffect> = new Map([
  ["add", publish(2, (call) => [member(call, 0, "queueName"), member(call, 0, "name")])],
  ["addBulk", publish(1, unspelled(2))],
])

export const WORKER_METHODS: ReadonlyMap<string, QueueEffect> = new Map([
  ["getNextJob", consume(2, unspelled(1))],
])

export const METHODS: Readonly<Record<BullmqRole, ReadonlyMap<string, QueueEffect>>> = {
  queue: QUEUE_METHODS,
  flow: FLOW_PRODUCER_METHODS,
  worker: WORKER_METHODS,
}

/** `new Worker(name, processor, opts, Connection)`, and a subclass's `super(…)` with the same arguments. */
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
  const members = call.objectArgs?.[index] ?? null
  const value = members !== null && Object.hasOwn(members, key) ? members[key] : null
  return value === null || value === undefined ? UNSPELLED : capSpelling(value)
}

// BullMQ names the jobs a scheduler adds after the scheduler where its template names none.
function scheduledJob(call: CallCandidate): string {
  if (call.argumentCount < 3) return argument(call, 0)
  const template = call.objectArgs?.[2] ?? null
  if (template === null) return UNSPELLED
  return Object.hasOwn(template, "name") ? member(call, 2, "name") : argument(call, 0)
}
