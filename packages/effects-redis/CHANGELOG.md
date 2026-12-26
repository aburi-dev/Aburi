# @aburi/effects-redis

## 0.1.2

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 2cc983e: The `Valkey` class iovalkey exports, and `Valkey.Cluster`, are read as its client: `this.valkey.get(id)` beside `import { Valkey } from "iovalkey"` and `private valkey = new Valkey()` is `x-redis:read` at `high`.
- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- b4b3532: New package `@aburi/effects-redis` classifies the commands an ioredis, iovalkey, node-redis (`redis`, `@redis/client`) or Upstash (`@upstash/redis`) client sends as `x-redis:read` or `x-redis:write`, as Redis's own command table flags each, and its Pub/Sub as `event.publish` and `event.subscribe`. A client is placed by the type it is declared with, a class of the workspace's own that extends it, the call that makes it (`createClient()`, `Redis.fromEnv()`), or the module it is imported from, each at `high`; a client an awaited call gives back, or one a type alias of the workspace declares, by its name (`client`, `this.redis`, `redisClient`) at `medium`. A `multi()` or `pipeline()` is classified per command. Method names are read as each client spells them (`hgetall`, `hGetAll`, `HGETALL`, `zRangeWithScores`, `getBuffer`), and ioredis's `call("SET", …)` by its first argument. `derivedBy` carries the command and its key, `effects-plugin:redis:<command>:<key>`. Scripts (`eval`, `evalsha`, `fcall`) and commands the source does not spell, such as `sendCommand([…])` or `pipeline([…])`, are declined on a client its type, the call that makes it or its module places, and left alone on one only its name places. `aburi init` now writes `effects-redis` for a workspace that depends on one of those packages.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
