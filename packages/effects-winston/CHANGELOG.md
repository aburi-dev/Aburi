# @aburi/effects-winston

## 0.1.2

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.12.0`, `@aburi/types@0.13.0`

## 0.1.1

### Patch Changes

- 353b1ff: Every first-party plugin's manifest now carries the version of the package it ships in, where each said `0.0.0`. The IR's `generator.plugins[]`, `aburi vocab` and `aburi doctor` name the release that ran, and `aburi diff --base <ir> --head <ir>` warns when the two sides loaded different releases of a plugin, whose changed classification otherwise read as edits. A stored extraction cache is filled again once, since its entries are checked against the manifests.
  
  `defineEffectsManifest` of `@aburi/plugin-registry/plugin-input` takes the plugin's version as a required third argument, and `EffectsPluginManifest["version"]` is a `string`. A call without it is refused when the plugin loads.
- 2cc983e: A field or a variable with no annotation is read as an instance of the class it is constructed from whether or not it can be assigned again, since TypeScript takes its type from the initializer: `private repo = new UserRepository()`, `static cache = new Map()`, `constructor(private repo = new UserRepository())`, `let repo = new UserRepository()` and `var` too, where only a `readonly` field and a `const` were read. A `new Proxy(new Redis(), handler)` is read as the `Redis` it stands before. In a JavaScript file, where nothing checks an assignment, a `let` or a `var` is read so only when the file assigns no variable of its name, and a field only when it assigns no member of its name, copies nothing onto `this` (`Object.assign(this, options)`, `this[key] = options[key]`) and gives no other field of its name another value. A component's top-level `let`, a Svelte prop among them, is not read, since its markup or its parent can set it.
  
  So `this.repo.find()` beside such a field resolves to `UserRepository.find` and takes its effects, and so does a call in another module through an exported `let`. An effect plugin places the call by the class and not by the name: `this.sessions.delete(id)` beside `private sessions = new Map()` in a file that imports Prisma is no longer a `db.write`, `this.local.emit("order.cached")` beside `private local = new EventEmitter2()` is an `event.publish`, and `this.hitCounter.add(1)` beside `private hitCounter = new HitCounter()`, a class of your own, is no longer dropped as an OpenTelemetry counter's. A stored IR reports these once, on the Symbols that make the calls and on their callers.
- Updated dependencies: `@aburi/plugin-registry@0.11.0`, `@aburi/types@0.12.0`

## 0.1.0

### Minor Changes

- 5d9af31: New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. A name an import binds is never placed by its name, so a workspace wrapper imported from a module beside the library, a namespace import and another package's `logger` keep their calls. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.
  
  `EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget, and an overrun lands in `stats.effectClassifyTimeouts[]`, whose warning now reads `N effect-plugin classify() or dropsCall() call(s) ran past the per-call budget; their answers were kept.` A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method`, one of `EFFECT_PLUGIN_CALL_METHODS` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`, and `DropCFilter.shouldDropCall` is removed: the scan asks `keeps(call)` before every drop rule, a plugin's `dropsCall` included, and `prefixDrops(call)` after it, so a caller composes the two. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.

### Patch Changes

- Updated dependencies: `@aburi/plugin-registry@0.10.0`, `@aburi/types@0.11.0`
