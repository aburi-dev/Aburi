# @aburi/effects-bullmq

## 0.1.0

### Minor Changes

- 529253b: New package `@aburi/effects-bullmq` classifies the jobs a BullMQ 5 or 6 (or BullMQ Pro) queue adds as `queue.publish`: a `Queue`'s `add`, `addBulk` and `upsertJobScheduler`, and a `FlowProducer`'s `add` and `addBulk`, on a receiver declared or constructed as one (`@InjectQueue("emails") private emails: Queue`, `const audit = new Queue("audit")`), on a class of the workspace's own that extends one, or imported from a module that constructs it. `new Worker(name, processor)`, a subclass's `super(name, processor)` and a hand-driven worker's `getNextJob` are `queue.consume`. `derivedBy` carries the queue and the job names the call spells, `effects-plugin:bullmq:publish:<queue>:<job>` and `effects-plugin:bullmq:consume:<queue>`, `*` where it spells none. The classes BullMQ 6's `withBackend` gives back, a worker subclass that declares no constructor, and a `super(…)` two classes below `Worker` are not read. `aburi init` now writes `effects-bullmq` for a workspace that depends on `bullmq` or `@taskforcesh/bullmq-pro`.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
