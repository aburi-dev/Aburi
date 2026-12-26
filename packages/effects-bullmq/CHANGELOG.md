# @aburi/effects-bullmq

## 0.1.2

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 529253b: New package `@aburi/effects-bullmq` classifies the jobs a BullMQ 5 or 6 (or BullMQ Pro) queue adds as `queue.publish`: a `Queue`'s `add`, `addBulk` and `upsertJobScheduler`, and a `FlowProducer`'s `add` and `addBulk`, on a receiver declared or constructed as one (`@InjectQueue("emails") private emails: Queue`, `const audit = new Queue("audit")`), on a class of the workspace's own that extends one, or imported from a module that constructs it. `new Worker(name, processor)`, a subclass's `super(name, processor)` and a hand-driven worker's `getNextJob` are `queue.consume`. `derivedBy` carries the queue and the job names the call spells, `effects-plugin:bullmq:publish:<queue>:<job>` and `effects-plugin:bullmq:consume:<queue>`, `*` where it spells none. The classes BullMQ 6's `withBackend` gives back, a worker subclass that declares no constructor, and a `super(…)` two classes below `Worker` are not read. `aburi init` now writes `effects-bullmq` for a workspace that depends on `bullmq` or `@taskforcesh/bullmq-pro`.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
