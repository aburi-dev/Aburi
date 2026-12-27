# @aburi/effects-node

Node.js effect plugin for `@aburi/core`. Classifies what a program asks of the
platform it runs on: the files it reads and writes, the commands it starts, the
environment, its exits and signals, timers, the clock, random values, the
requests of `node:http` and WebSockets. Without it these are calls like any
other in `Symbol.calls[]`, and a read of `process.env`, which is no call, is not
in the IR at all.

```ts
import { exec } from "node:child_process"
import { writeFile } from "node:fs/promises"
import { promisify } from "node:util"

const run = promisify(exec)

export async function release(tag: string) {
  await writeFile("VERSION", tag)
  await run(`git push origin ${tag}`)
  if (process.env.CI === undefined) process.exit(1)
}
// fs.write      `writeFile`       effects-plugin:node:fs.writeFile:VERSION
// process.spawn `run`             effects-plugin:node:child_process.exec:git push origin *
// process.exit  `process.exit`    effects-plugin:node:process.exit:1
// env.read      `process.env.CI`  effects-plugin:node:process.env:CI
```

| Effect | From |
|---|---|
| `fs.read`, `fs.write` | `node:fs`, `node:fs/promises`, `fs-extra` and `graceful-fs`, with `Sync` or not; `open` by its flags; a `FileHandle`'s methods |
| `process.spawn` | `node:child_process`, `cluster.fork`, `execa` of any version, `zx`'s `$` and `cross-spawn` |
| `env.read`, `env.write` | a member of `process.env` or `import.meta.env` read, assigned or deleted; `process.loadEnvFile()` and `dotenv`'s `config()` |
| `process.exit` | `process.exit()`, `process.abort()`, and an assignment to `process.exitCode` |
| `process.signal` | a listener on `process` for a `SIG…` event, `process.kill()`, and a child process's `kill()` |
| `network.http` | `request` and `get` of `node:http` and `node:https`, with the request's method and URL |
| `network.ws` | `new WebSocket(url)`, the platform's or `ws`'s, and `send`, `ping` and `pong` on one |
| `time.timer` | `setTimeout`, `setInterval`, `setImmediate`, and `node:timers/promises` |
| `time.now` | `Date.now()`, `new Date()`, `performance.now()`, `process.hrtime()`, `Temporal.Now` |
| `random` | `Math.random()`, and `node:crypto`'s and the global `crypto`'s random functions |

A function is placed by the import or the `require` that binds it, through a
re-export too, and a global by nothing in the file declaring its name:
`exec("select 1")` beside `import { exec } from "./sql"` and `process.exit()` on
a parameter named `process` are left alone. Every effect is `high`, but for one:
a function another module makes with `promisify` is `medium`, since the name it
was made of is that module's.

`$` handed options alone starts nothing and gives back a `$` with those bound,
so `` $({ quiet: true })`npm ci` `` is one `process.spawn`, and so is `` q`ls` ``
beside `const q = $({ quiet: true })`.

`derivedBy` names the function, one way however the file reaches it
(`fs.readFile` for `fs.promises.readFile`), then what it acts on where an
argument says: a path, a command, an exit code, a signal, a variable, a URL. A
template's substitutions are each `*`, and so is a value the source does not
spell. The text is cut to 120 code points plus `...`.

`fs.open` with flags that are no string (`fs.constants.O_RDWR`), and a listener
on `process` for an event held in a variable, are recorded in
`stats.declinedCalls` rather than guessed.

An assignment to a variable carries the clause `write`, and a file opened to be
written its flags (`flags.w`), so a read that turns into a write is a logic
change although both name the same target.

## Leaving some out

`suppress` takes the name as the code writes it, a variable's included:

```json
{ "effects": ["effects-node"], "suppress": ["setTimeout", "process.env.NODE_ENV"] }
```

## Known limitations

- **An alias is not followed.** A call of `load` beside `const load =
  fs.readFile` is no effect, and a read of `env.PORT` beside `const env =
  process.env` is not named: the line that takes `process.env` whole is the one
  that reads the environment.
- **A `require` is read whole or at its first member.** `require("fs").rmSync(p)`
  is read, and `const cp = require("child_process")` inside a function, but not
  `const { exec } = require("child_process")` there, nor
  `require("fs").promises.rm(p)`.
- **A file handle is one by its type.** `file.write(…)` is read beside
  `file: FileHandle`, and not beside `const file = await open(path)`, whose
  `open` is.
- **`net`, `tls`, `dgram`, `dns` and `http2` are not read**, and neither is a
  server's `listen` or a stream's `write`.

## Install

```bash
pnpm add -D @aburi/effects-node
```

## Usage

```ts
import { nodeEffectsPlugin } from "@aburi/effects-node"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-node"] }
```

`aburi init` lists it for a workspace that depends on `@types/node`, one of the
packages above, or a framework whose code runs on Node.js: Astro, Express,
Fastify, Koa, NestJS, Next.js, Nitro and Nuxt, React Router, Remix and SvelteKit.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
