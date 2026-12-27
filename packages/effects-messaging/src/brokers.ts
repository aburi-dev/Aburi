import type { LibraryModel } from "@aburi/plugin-registry/library-calls"
import {
  EMITTER_METHODS,
  type ImportGate,
  identifierWords,
  membersOfRole,
  spelledArgument,
  spelledMember,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import type { CallCandidate } from "@aburi/types"

/**
 * What an object of a broker's client is:
 * - `kafka`, `amqp`: the package.
 * - `kafkaClient`: what `new Kafka()` makes, whose `producer()` and `consumer()` give the next two.
 * - `producer`: sends to Kafka, a transaction of its own included.
 * - `consumer`: takes from Kafka.
 * - `connection`: a connection to an AMQP broker, which opens channels.
 * - `channel`: sends to an AMQP broker and takes from it.
 */
export type BrokerRole =
  "kafka" | "kafkaClient" | "producer" | "consumer" | "amqp" | "connection" | "channel"

const KAFKA_PACKAGES = ["kafkajs", "@confluentinc/kafka-javascript"] as const
const AMQP_PACKAGES = ["amqplib", "amqp-connection-manager"] as const

/** The packages whose exports are read as a broker's client. */
export const MESSAGING_PACKAGES_LIST: readonly string[] = [...KAFKA_PACKAGES, ...AMQP_PACKAGES]

const MODULES: ReadonlyMap<string, BrokerRole> = new Map<string, BrokerRole>([
  ...KAFKA_PACKAGES.map((name) => [name, "kafka"] as const),
  ...AMQP_PACKAGES.map((name) => [name, "amqp"] as const),
  ["amqplib/callback_api", "amqp"],
])

/** What a call hands a broker, or takes from it. */
export interface BrokerCall {
  readonly effectId: "queue.publish" | "queue.consume"
  /** The topic, the queue or the exchange and its routing key, each as far as the source spells it. */
  readonly address: (call: CallCandidate) => readonly string[]
  /** The argument that says how, whose keys are its clauses; those that spell the address aside. */
  readonly options: number
}

const nowhereSpelled = (): readonly string[] => [UNSPELLED]

const topicOf = (call: CallCandidate): readonly string[] => [
  spelledMember(call, 0, "topic") ?? UNSPELLED,
]

const queueOf = (call: CallCandidate): readonly string[] => [spelledArgument(call, 0) ?? UNSPELLED]

// The exchange with no name hands a message to the queue its key names, and one that hands a message
// to every queue is given no key.
const exchangeAndKeyOf = (call: CallCandidate): readonly string[] =>
  [0, 1].map((at) => spelledArgument(call, at) ?? UNSPELLED).filter((name) => name !== "")

const PRODUCER_CALLS: Readonly<Record<string, BrokerCall>> = {
  send: { effectId: "queue.publish", address: topicOf, options: 0 },
  sendBatch: { effectId: "queue.publish", address: nowhereSpelled, options: 0 },
}

const CONSUMER_CALLS: Readonly<Record<string, BrokerCall>> = {
  run: { effectId: "queue.consume", address: nowhereSpelled, options: 0 },
  subscribe: { effectId: "queue.consume", address: topicOf, options: 0 },
}

const CHANNEL_CALLS: Readonly<Record<string, BrokerCall>> = {
  consume: { effectId: "queue.consume", address: queueOf, options: 2 },
  get: { effectId: "queue.consume", address: queueOf, options: 1 },
  publish: { effectId: "queue.publish", address: exchangeAndKeyOf, options: 3 },
  sendToQueue: { effectId: "queue.publish", address: queueOf, options: 2 },
}

const CALLS: Readonly<Partial<Record<BrokerRole, Readonly<Record<string, BrokerCall>>>>> = {
  producer: PRODUCER_CALLS,
  consumer: CONSUMER_CALLS,
  channel: CHANNEL_CALLS,
}

export function brokerCallOf(role: BrokerRole, method: string): BrokerCall | null {
  const own = CALLS[role]
  return own !== undefined && Object.hasOwn(own, method) ? (own[method] ?? null) : null
}

/** The last word of a name, and what it says the thing is. */
const NAMES: ReadonlyMap<string, BrokerRole> = new Map<string, BrokerRole>([
  ["amqp", "connection"],
  ["ch", "channel"],
  ["channel", "channel"],
  ["conn", "connection"],
  ["connection", "connection"],
  ["consumer", "consumer"],
  ["kafka", "kafkaClient"],
  ["producer", "producer"],
  ["rabbitmq", "connection"],
])

const REACHED: ReadonlySet<ImportGate> = new Set<ImportGate>(["direct", "bound", "reached"])

export const BROKERS: LibraryModel<BrokerRole> = {
  module: (source) => MODULES.get(source) ?? null,
  members: {
    kafka: {
      ...membersOfRole("producer", ["Producer", "Sender", "Transaction"]),
      Consumer: "consumer",
      Kafka: "kafkaClient",
      // Confluent's client keeps the interface it shares with KafkaJS here.
      KafkaJS: "kafka",
      default: "kafka",
    },
    kafkaClient: { admin: null, consumer: "consumer", logger: null, producer: "producer" },
    producer: {
      ...membersOfRole(null, Object.keys(PRODUCER_CALLS)),
      ...membersOfRole("producer", [...EMITTER_METHODS, "transaction"]),
    },
    consumer: {
      ...membersOfRole(null, Object.keys(CONSUMER_CALLS)),
      ...membersOfRole("consumer", EMITTER_METHODS),
    },
    amqp: {
      ...membersOfRole("channel", ["Channel", "ChannelWrapper", "ConfirmChannel"]),
      ...membersOfRole("connection", [
        "AmqpConnectionManager",
        "ChannelModel",
        "Connection",
        "connect",
      ]),
      default: "amqp",
    },
    connection: {
      ...membersOfRole("connection", EMITTER_METHODS),
      ...membersOfRole("channel", ["createChannel", "createConfirmChannel"]),
    },
    channel: {
      ...membersOfRole(null, Object.keys(CHANNEL_CALLS)),
      ...membersOfRole("channel", EMITTER_METHODS),
    },
  },
  named: (name) => NAMES.get(identifierWords(name).at(-1) ?? "") ?? null,
  gates: () => REACHED,
}
