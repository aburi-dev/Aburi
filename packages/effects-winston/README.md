# @aburi/effects-winston

winston plugin for `@aburi/core`. Drops every call into `winston`, `logform`,
`winston-transport`, `winston-daily-rotate-file` and `nest-winston`, and every
call on a logger, format, transport or profiler they make, from `effects[]` and
`calls[]`. A log line is not what a reviewer reads a diff for, so a change that
only adds logging leaves the method's calls as they were. The plugin classifies
nothing and declares no effects.

## What it drops

| Placed by | Example |
|---|---|
| a call of a function a winston module exports, or on what its module holds | `winston.createLogger(…)`, `winston.info(…)` on the default logger, `winston.loggers.get("audit").warn(…)`, `new winston.transports.Console()`, `format.combine(format.json())` |
| a type a winston module exports, or a class of your own that extends one | `this.logger.info(…)` beside `@Inject(WINSTON_MODULE_PROVIDER) private readonly logger: Logger` from `winston`; `this.logger.log(…)` beside `logger: WinstonLogger`; `this.emit(…)` in `class SlackTransport extends Transport` |
| the call that made the receiver | `timer.done(…)` beside `const timer = logger.startTimer()`; `log.warn(…)` beside `const log = logger.child({ module: "billing" })` |
| what an imported name holds | `logger.info(…)` beside `import { logger } from "./lib/logger"`, where `lib/logger.ts` writes `export const logger = winston.createLogger(…)` |
| its name, with a method only a logger has | `this.logger.debug(…)`, `auditLog.notice(…)`: a last word `logger` or `log`, with a level method (npm's, cli's and syslog's), `log`, `child`, `profile`, `startTimer`, `isLevelEnabled` or an `is…Enabled` |

A name places a logger only in a file that reaches winston: one that imports a
winston module, or imports anything from a module of yours that does. A type,
the call that made the receiver and what an imported name holds decide alone,
so `this.logger.log(…)` beside `logger: LoggerService` from `@nestjs/common`
(`WINSTON_MODULE_NEST_PROVIDER`) and `this.cache.add(key)` stay in `calls[]`.
A name an import binds is never placed by its name: `logger.error(…)` beside
`import { logger } from "./logging"`, where `logging.ts` exports a wrapper of
its own, and `log.warn(…)` beside `import * as log from "./logging"` stay in
`calls[]`.

## Known limitations

- **A function taken out of a winston object is not placed:**
  `combine(timestamp(), json())` beside `const { combine, timestamp, json } = format`
  stays in `calls[]`.
- **A logger a function of your own gives back is not placed:**
  `getLogger().info(…)` stays in `calls[]`.
- **A logger by its name, with a level of your own,** is not placed:
  `logger.audit(…)` beside `createLogger({ levels: { audit: 0 } })` is placed
  only where the call that made `logger`, or what an imported `logger` holds,
  places it.
- **A class field with neither a type nor `readonly`** is placed by its name:
  `this.auditLog.info(…)` beside `private auditLog = new AuditTrail()` is
  dropped, where the same field `readonly`, or with a type, is kept: its class
  is your own.

`config.suppress` drops a call these leave in `calls[]` by its spelling, and
`config.keep` keeps one they drop.

## Install

```bash
pnpm add -D @aburi/effects-winston
```

## Usage

```ts
import { winstonEffectsPlugin } from "@aburi/effects-winston"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-winston"] }
```

`aburi init` lists it for a workspace that depends on `winston`, `logform`,
`winston-transport`, `winston-daily-rotate-file` or `nest-winston`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
