# @aburi/plugin-process

## 0.2.0

### Minor Changes

- 01c59d1: Add `onStart`, run on each process the helper starts before any other request reaches it, and `start()`, which starts the process and resolves once `onStart` has finished. A parser that has to be told something first, such as an `initialize`, is now told it again when the helper replaces it after a crash, so the files after the one that killed it are parsed rather than refused. `onStart` sends through the process it is given, and has `timeoutMs` to send each request or finish whenever none is waiting. A failed `onStart` rejects with `start-failed` and counts toward `abandoned`, and answers to its requests do not count as the process answering.

## 0.1.0

### Minor Changes

- 6940062: Add `@aburi/plugin-process`, which drives a parser or classifier written in another language from a JavaScript plugin: one long-lived process per scan answering JSON-RPC requests over stdio, with a per-request timeout, a response size cap, a fresh process for the next request after one crashes or times out, and an end to retrying after three in a row end without answering. Closing ends every process it started, closing stdin first and then signalling, and holds the host until they have exited. A failed request is a `PluginProcessError`, recognised by `isPluginProcessError` across package copies, carrying the process's JSON-RPC error on `rpcError` when it answered with one.

### Patch Changes

- 6e1e180: Declare `engines.node` as `>=24`, the Node.js version the documentation already requires, so a package manager can say so on an older Node instead of the package failing at run time.
