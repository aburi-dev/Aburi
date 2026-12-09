# @aburi/effects-bullmq

BullMQ effect plugin for `@aburi/core`. Classifies the jobs a BullMQ 5 or 6
(or BullMQ Pro) `Queue` and `FlowProducer` add as the core `queue.publish`
effect, and a `Worker` that takes a queue's jobs as `queue.consume`, so a
reviewer sees that a handler now enqueues work, and its callers get the effect
by propagation.

## Receivers

A receiver is placed by what the source says it is, never by its name, so
`this.sent.add(to)` beside `sent = new Set<string>()` is left alone in a file
that imports BullMQ.

| Placed by | Example |
|---|---|
| a class `bullmq` or `@taskforcesh/bullmq-pro` exports | `this.emails.add(…)` beside `@InjectQueue("emails") private emails: Queue`; `audit.addBulk(…)` beside `const audit = new Queue("audit")`; `FlowProducer`, `Worker`, `QueuePro`, `FlowProducerPro`, `WorkerPro` |
| a class of your own that extends one | `this.add(…)` in `class EmailQueue extends Queue` |
| what an imported name holds | `reports.add(…)` beside `import { reports } from "./queues"`, where `./queues` writes `export const reports = new Queue("reports")` |

## Calls

| Receiver | Call | Effect | `derivedBy` |
|---|---|---|---|
| queue | `add(name, data, opts)` | `queue.publish` | `effects-plugin:bullmq:publish:*:<name>` |
| queue | `addBulk(jobs)` | `queue.publish` | `effects-plugin:bullmq:publish:*:*` |
| queue | `upsertJobScheduler(id, repeat, template)` | `queue.publish` | `effects-plugin:bullmq:publish:*:<template name, or id>` |
| flow producer | `add(flow, opts)` | `queue.publish` | `effects-plugin:bullmq:publish:<flow's queueName>:<flow's name>` |
| flow producer | `addBulk(flows)` | `queue.publish` | `effects-plugin:bullmq:publish:*:*` |
| worker | `new Worker(name, processor, opts, …)`, a subclass's `super(name, processor, opts, …)` | `queue.consume` | `effects-plugin:bullmq:consume:<name>` |
| worker | `getNextJob(token, opts)` | `queue.consume` | `effects-plugin:bullmq:consume:*` |

A name is a literal's value or a template's text, each substitution read as
`*`, and `*` where the call spells neither. Each effect is `high`, and `medium`
with more arguments than the call takes or through a computed member.

```ts
constructor(@InjectQueue("emails") private readonly emails: Queue) {}

async welcome(to: string) {
  await this.emails.add("welcome", { to })
  // queue.publish `this.emails.add`, effects-plugin:bullmq:publish:*:welcome
}
```

A worker built without a processor, or with `null` or `undefined` in its
place, takes jobs only through `getNextJob`, so its construction is left in `calls[]`. So are
`new Queue(…)` and `new FlowProducer(…)`, a queue's reads (`getJobs`, `count`,
…) and upkeep (`pause`, `drain`, `clean`, `obliterate`, `remove`, …), and a
worker's `run`.

## Known limitations

- **A queue's own name is not in its jobs' effects.** `Effect.target` is the
  callee (`this.emails.add`), as for every plugin, and the queue's name is
  written where the queue is constructed or injected (`new Queue("emails")`,
  `@InjectQueue("emails")`), which reaches the plugin nowhere. A queue's `add`
  reads `*` for its queue; a flow and a worker spell theirs at the call.
- **A NestJS processor is not marked.** The `process` method of a
  `@Processor("emails")` class that extends `WorkerHost` holds no call that
  takes a job: `@nestjs/bullmq` builds the worker that runs it.
- **A queue a function of your own gives back is not placed,** even one declared
  to return it: `this.getQueue(name).add(…)` beside
  `private getQueue(name: string): Queue` stays in `calls[]`. The plugin is
  handed the call that made the receiver, not the type its declaration names.
- **The classes BullMQ 6's `withBackend` gives back are not placed.**
  `const { Queue, Worker } = withBackend(createPostgresBackend)` binds them in
  your module, and the plugin reads a class through the import that binds it,
  so `new Worker("emails", processor)` and the `add` of a queue built from them
  stay in `calls[]`. Import the classes from `bullmq` and pass the backend
  factory to their constructors instead.
- **A worker subclass is read only through its own `super(…)`.**
  `new EmailWorker("emails", processor)` beside `class EmailWorker extends
  Worker {}`, which declares no constructor, is not marked: a `new` is read
  through the import that binds its class. Nor is a `super(…)` two classes
  down, in `class Mailer extends Base` beside `class Base extends Worker`: the
  arguments `Base`'s own constructor takes need not be `Worker`'s.
- **Bull**, BullMQ's predecessor (`bull`, `@nestjs/bull`), is not read.

## Install

```bash
pnpm add -D @aburi/effects-bullmq
```

## Usage

```ts
import { bullmqEffectsPlugin } from "@aburi/effects-bullmq"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-bullmq"] }
```

`aburi init` lists it for a workspace that depends on `bullmq` or
`@taskforcesh/bullmq-pro`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
