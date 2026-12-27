# @aburi/effects-messaging

Message broker effect plugin for `@aburi/core`. Classifies what a producer, a
consumer or a channel sends and takes into the core `queue.publish` and
`queue.consume` effects. It reads `kafkajs`, the interface
`@confluentinc/kafka-javascript` shares with it, `amqplib` and
`amqp-connection-manager`.

```ts
await producer.send({ topic: "orders", acks: -1, messages: [{ key: id, value }] })
// queue.publish `producer.send`, effects-plugin:messaging:publish:orders
// clauses `acks`, `messages.key`, `messages.value`
await channel.consume("jobs", handle, { noAck: true })
// queue.consume `channel.consume`, effects-plugin:messaging:consume:jobs
// clause `noAck`
```

The clauses go into the IR beside the effect, so a consumer that no longer
acknowledges what it takes is a logic change in `aburi diff`. They are keys and
never values.

## Methods

| Receiver | Method | Effect | `derivedBy` ends in |
|---|---|---|---|
| Kafka producer, or a transaction of its own | `send` | `queue.publish` | the topic |
| Kafka producer, or a transaction of its own | `sendBatch` | `queue.publish` | `*` |
| Kafka consumer | `subscribe` | `queue.consume` | the topic, `*` for several |
| Kafka consumer | `run` | `queue.consume` | `*` |
| AMQP channel | `sendToQueue` | `queue.publish` | the queue |
| AMQP channel | `publish` | `queue.publish` | the exchange and its routing key, `events:user.created` |
| AMQP channel | `consume`, `get` | `queue.consume` | the queue |

A name the source spells in part keeps what it spells (`orders.*`), and one it
does not spell is `*`. The exchange with no name hands a message to the queue its
key names, so `channel.publish("", "jobs", body)` ends in `jobs`.

Connecting, acknowledging, committing offsets, and declaring topics, queues and
exchanges have no effect.

## Receivers

What the source declares places a receiver at `high`: a type
(`channel: Channel`, `producer: Producer`), the calls that gave it
(`new Kafka(config).producer()`, `await connection.createChannel()`), in the file
or in the module it is imported from.

Where it declares nothing, a name does, at `medium`, in a file that reaches one of
the packages: `producer`, `consumer`, `kafka`, `channel`, `ch`, `connection`,
`conn`, `amqp` and `rabbitmq`, alone or at the end of a longer name. The callbacks
of `amqplib/callback_api` are handed theirs this way.

## Known limitations

- **What handles a message is not told from the code around it.** The function
  handed to `run` or `consume` is read as part of the function that hands it over.
- **NestJS's microservice clients are not read**: `client.emit(…)` of a
  `ClientKafka` or a `ClientRMQ` stays a call.

## Install

```bash
pnpm add -D @aburi/effects-messaging
```

## Usage

```ts
import { messagingEffectsPlugin } from "@aburi/effects-messaging"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-messaging"] }
```

`aburi init` lists it for a workspace that depends on one of the packages above.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
