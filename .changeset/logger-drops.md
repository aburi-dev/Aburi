---
"@aburi/effects-pino": minor
"@aburi/effects-winston": minor
"@aburi/effects-otel": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/cli": minor
---

New packages `@aburi/effects-pino`, `@aburi/effects-winston` and `@aburi/effects-otel` drop every call into pino (`pino`, `pino-http`, `nestjs-pino`), winston (`winston`, `logform`, `winston-transport`, `winston-daily-rotate-file`, `nest-winston`) and OpenTelemetry (`@opentelemetry/api`, `@opentelemetry/api-logs`), and every call on a logger, span, meter or instrument they hand out, from `effects[]` and `calls[]`, so a change that only adds logging or tracing leaves a method's calls as they were. A receiver is placed by the type it is declared with, a class of the workspace's own that extends one, the call that made it (`pino().child({ … })`, `logger.startTimer()`, `meter.createCounter("c")`), or what a name imported from a workspace module holds; failing those, by a name that says what it is (`logger`, `auditLog`, `span`, `requestCounter`) beside a method that object has, in a file that imports the library or anything from a workspace module that does. They classify nothing and declare no effects. `aburi init` now writes each for a workspace that depends on one of those packages.

`EffectPlugin` gains `dropsCall(call, ctx)`: a plugin answers `true` to drop a call as drop-list category C, for a receiver no `dropCallees` prefix can name. It is asked after `config.keep` and the prefixes, before any plugin classifies the call, of every call but one of a workspace method; it is held to `classify`'s contract and budget. A Promise fails the scan with `scan-plugin-misconfigured`; a throw, or an answer that is not a boolean, reads as `false`, so the next plugin is asked and a call none drops is classified. The scan warns once per plugin, apart from its `classify` failures, `Plugin <name> threw deciding whether to drop <target> at <file>:<line>: <error>. Read as false; the next plugin is asked.`, counts them among its incidents on a line of their own, and lists each in `ScanResult.classifyFailures`, whose entries now name the `method` (`classify` or `dropsCall`). They stay out of `stats.effectClassifyFailures[]`: a drop left undone keeps a call and loses no effect. `@aburi/core` exports `dropsCallWithTimeout`. `@aburi/plugin-registry/library-calls` exports `isLibraryCall` and `LibraryModel`, which read a call as a library's from a model of the roles its objects play and what each member gives back.
