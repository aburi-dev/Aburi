import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { messagingEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("messaging-effects")

/** What `id` does: each effect's id, address, confidence and clauses. */
async function read(files: Record<string, readonly string[]>, id = "ts:src/a.ts#run") {
  const { effects } = await readEffects(
    workspace,
    { languages: [langTypescriptPlugin], effects: [messagingEffectsPlugin] },
    Object.fromEntries(Object.entries(files).map(([name, lines]) => [`src/${name}`, lines])),
    id,
  )
  return effects.map(effectLine)
}

const running = (header: readonly string[], ...body: string[]) => ({
  "a.ts": [...header, "export async function run(id: string, input: Input) {", ...body, "}"],
})

describe("scan — what KafkaJS sends and takes", () => {
  const KAFKA = [
    'import { Kafka } from "kafkajs"',
    'const it = new Kafka({ clientId: "app", brokers: [] })',
    "const events = it.producer()",
    'const orders = it.consumer({ groupId: "orders" })',
  ]

  it.each<[string, string, readonly string[]]>([
    [
      "a message to a topic, by its keys and how it is sent",
      'await events.send({ topic: "orders", acks: -1, messages: [{ key: id, value: input.text }] })',
      ["queue.publish events.send publish:orders high acks messages.key messages.value"],
    ],
    [
      "a topic spelled in part",
      `await events.send({ topic: \`orders.\${id}\`, messages: [] })`,
      ["queue.publish events.send publish:orders.* high messages"],
    ],
    [
      "a batch, whose topics are many",
      "await events.sendBatch({ topicMessages: input.batches })",
      ["queue.publish events.sendBatch publish:* high topicMessages"],
    ],
    [
      "what a transaction sends",
      [
        "const own = await events.transaction()",
        'await own.send({ topic: "orders", messages: [] })',
        "await own.commit()",
      ].join("\n"),
      ["queue.publish own.send publish:orders high messages"],
    ],
    [
      "a topic it takes from, and what takes it",
      [
        'await orders.subscribe({ topic: "orders", fromBeginning: true })',
        "await orders.run({ autoCommit: false, eachMessage: async () => {} })",
      ].join("\n"),
      [
        "queue.consume orders.subscribe consume:orders high fromBeginning",
        "queue.consume orders.run consume:* high autoCommit eachMessage",
      ],
    ],
    [
      "several topics it takes from",
      'await orders.subscribe({ topics: ["orders", "refunds"] })',
      ["queue.consume orders.subscribe consume:* high topics"],
    ],
  ])("reads %s", async (_label, body, effects) => {
    expect(await read(running(KAFKA, body))).toEqual(effects)
  })

  it.each([
    ["a connection", "await events.connect()\nawait orders.disconnect()"],
    ["a consumer's place", "orders.pause([])\nawait orders.commitOffsets([])"],
    ["a cluster's settings", "await it.admin().createTopics({ topics: [] })"],
  ])("reads nothing of %s", async (_label, body) => {
    expect(await read(running(KAFKA, body))).toEqual([])
  })
})

describe("scan — what an AMQP channel sends and takes", () => {
  const AMQP = [
    'import amqp from "amqplib"',
    'const it = await (await amqp.connect("amqp://localhost")).createChannel()',
  ]

  it.each<[string, string, string]>([
    [
      "a message to a queue",
      'it.sendToQueue("jobs", Buffer.from(id), { persistent: true })',
      "queue.publish it.sendToQueue publish:jobs high persistent",
    ],
    [
      "a message to an exchange, by its key",
      'it.publish("events", "user.created", Buffer.from(id))',
      "queue.publish it.publish publish:events:user.created high",
    ],
    [
      "a message to an exchange that reads no key",
      'it.publish("events", "", Buffer.from(id), { expiration: 1000 })',
      "queue.publish it.publish publish:events high expiration",
    ],
    [
      "a message to the exchange with no name, which is to a queue",
      'it.publish("", "jobs", Buffer.from(id))',
      "queue.publish it.publish publish:jobs high",
    ],
    [
      "every message of a queue",
      'await it.consume("jobs", (message) => it.ack(message), { noAck: false })',
      "queue.consume it.consume consume:jobs high noAck",
    ],
    ["one message of a queue", "await it.get(input.queue)", "queue.consume it.get consume:* high"],
  ])("reads %s", async (_label, body, effect) => {
    expect(await read(running(AMQP, body))).toEqual([effect])
  })

  it("reads nothing of the queues and the exchanges it declares", async () => {
    const body = 'await it.assertQueue("jobs")\nawait it.bindQueue("jobs", "events", "user.*")'
    expect(await read(running(AMQP, body))).toEqual([])
  })
})

describe("scan — where a broker's client comes from", () => {
  it.each<[string, Record<string, readonly string[]>, string]>([
    [
      "a module of the workspace makes it",
      {
        "kafka.ts": [
          'import { Kafka } from "kafkajs"',
          "const client = new Kafka(config)",
          "export const events = client.producer()",
        ],
        ...running(
          ['import { events } from "./kafka"'],
          'await events.send({ topic: "orders", messages: [] })',
        ),
      },
      "queue.publish events.send publish:orders high messages",
    ],
    [
      "another module makes the client",
      {
        "kafka.ts": ['import { Kafka } from "kafkajs"', "export const client = new Kafka(config)"],
        "events.ts": [
          'import { client } from "./kafka"',
          "export const events = client.producer()",
        ],
        ...running(
          ['import { events } from "./events"'],
          'await events.send({ topic: "orders", messages: [] })',
        ),
      },
      "queue.publish events.send publish:orders high messages",
    ],
    [
      "a type declares it",
      running(
        ['import type { ConfirmChannel } from "amqplib"', "const out: ConfirmChannel = open()"],
        'out.sendToQueue("jobs", input.body)',
      ),
      "queue.publish out.sendToQueue publish:jobs high",
    ],
    [
      "Confluent's client makes it, through the interface it shares with KafkaJS",
      running(
        [
          'import { KafkaJS } from "@confluentinc/kafka-javascript"',
          "const events = new KafkaJS.Kafka({}).producer()",
        ],
        'await events.send({ topic: "orders", messages: [] })',
      ),
      "queue.publish events.send publish:orders high messages",
    ],
    [
      "a connection manager opens it",
      running(
        [
          'import amqp from "amqp-connection-manager"',
          'const out = amqp.connect(["amqp://localhost"]).createChannel({ json: true })',
        ],
        'await out.sendToQueue("jobs", input)',
      ),
      "queue.publish out.sendToQueue publish:jobs high",
    ],
    [
      "a callback is handed it, by its name",
      running(
        ['import * as amqp from "amqplib/callback_api"'],
        "amqp.connect(id, (_error, connection) => {",
        '  connection.createChannel((_failed, channel) => channel.sendToQueue("jobs", input.body))',
        "})",
      ),
      "queue.publish channel.sendToQueue publish:jobs medium",
    ],
  ])("reads one %s", async (_label, files, effect) => {
    expect(await read(files)).toEqual([effect])
  })

  it.each<[string, Record<string, readonly string[]>]>([
    [
      "a name in a file that reaches no broker",
      running([], 'channel.publish("events", "", id)', "await producer.send({ topic: id })"),
    ],
    [
      "another package's producer",
      running(
        [
          'import { Kafka } from "kafkajs"',
          'import { Producer } from "other-queue"',
          "const producer = new Producer()",
        ],
        "await producer.send({ topic: id })",
      ),
    ],
  ])("reads nothing of %s", async (_label, files) => {
    expect(await read(files)).toEqual([])
  })
})
