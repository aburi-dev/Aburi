---
"@aburi/effects-node": minor
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/cli": minor
---

`@aburi/effects-node` reads what a program asks of Node.js itself: files (`fs.read`, `fs.write`), child processes (`process.spawn`), `process.env` and `import.meta.env` (`env.read`, `env.write`), `process.exit` and signals, `node:http` and `node:https`, timers, the clock, random values and WebSockets, also through `fs-extra`, `execa`, `zx`, `cross-spawn`, `dotenv` and `ws`. `aburi init` lists it for a workspace that runs on Node.js. Until now no plugin emitted these ids, so writing a file or running a shell command was an unnamed call in the report, and reading `process.env` was not in it.

`process.spawn`, "Child process started", is a new id of the core vocabulary.

A request made through `http.request` or an options object with a numeric `port` names it: `@aburi/lang-typescript` gives a plugin an object literal's numbers beside its strings.

An effects plugin can now classify a member of the platform that is read or assigned rather than called, through an optional `classifyAccess`. `@aburi/lang-typescript` lists them (`process.env.PORT`, `const { PORT } = process.env`, `delete process.env.PORT`), and `suppress` and `keep` name one as they name a call.
