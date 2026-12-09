# @aburi/effects-pino

pino plugin for `@aburi/core`. Drops every call into `pino`, `pino-http` and
`nestjs-pino`, and every call on a logger they make, from `effects[]` and
`calls[]`. A log line is not what a reviewer reads a diff for, so a change that
only adds logging leaves the method's calls as they were. The plugin classifies
nothing and declares no effects.

## What it drops

| Placed by | Example |
|---|---|
| a call of pino, or of a function a pino module exports | `pino({ level: "info" })`, `pino.destination(1)`, `pinoHttp()` |
| a type a pino module exports, or a class of your own that extends one | `this.logger.info(…)` beside `logger: PinoLogger` or `logger: Logger` from `nestjs-pino`; `this.info(…)` in `class AppLogger extends PinoLogger` |
| the call that made the logger, through `child(…)` | `log.warn(…)` beside `const log = pino().child({ module: "billing" })` |
| what an imported name holds | `logger.info(…)` beside `import { logger } from "./lib/logger"`, where `lib/logger.ts` writes `export const logger = pino()` |
| its name, with a method only a logger has | `this.logger.debug(…)`, `auditLog.child({ id }).trace(…)`: a last word `logger` or `log`, with a level method (`trace` … `fatal`, `silent`), `child`, `isLevelEnabled`, `bindings` or `setBindings` |

A name places a logger only in a file that reaches pino: one that imports a
pino module, or imports anything from a module of yours that does. A type, the
call that made the receiver and what an imported name holds decide alone, so
`this.logger.log(…)` beside `logger: Logger` from `@nestjs/common` and
`log.push(…)` beside `log: string[]` stay in `calls[]`. A name an import binds
is never placed by its name: `logger.error(…)` beside
`import { logger } from "./logging"`, where `logging.ts` exports a wrapper of
its own, `log.warn(…)` beside `import * as log from "./logging"`, and
`logger.info(…)` beside `import { logger } from "firebase-functions"` stay in
`calls[]`.

## Known limitations

- **A logger a framework hands out under its own name** is placed by that name
  alone: Fastify's `request.log` and `pino-http`'s `req.log` stay in `calls[]` in
  a file that reaches no pino module.
- **A logger a function of your own gives back is not placed:**
  `getLogger().info(…)` stays in `calls[]`.
- **A class field with neither a type nor `readonly`** is placed by its name:
  `this.auditLog.info(…)` beside `private auditLog = new AuditTrail()` is
  dropped, where the same field `readonly`, or with a type, is kept: its class
  is your own.

`config.suppress` drops a call these leave in `calls[]` by its spelling, and
`config.keep` keeps one they drop.

## Install

```bash
pnpm add -D @aburi/effects-pino
```

## Usage

```ts
import { pinoEffectsPlugin } from "@aburi/effects-pino"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-pino"] }
```

`aburi init` lists it for a workspace that depends on `pino`, `pino-http` or
`nestjs-pino`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
