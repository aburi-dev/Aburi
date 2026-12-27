# @aburi/effects-socketio

Socket.IO effect plugin for `@aburi/core`. Classifies what a program sends over
Socket.IO, and a client's connection, into the core `network.ws` effect.

```ts
io.to(room).emit("message", { text })
// network.ws `io.to.emit`, effects-plugin:socketio:emit:message
// clauses `text`, `to`
```

The clauses go into the IR beside the effect, so a message that is no longer
kept to a room is a logic change in `aburi diff`. They say which sockets a
message goes to (`to`, `except`, `broadcast` …) and the keys of what is sent,
`*` for what the call does not spell, and never values.

## Calls

| Object | Method | `derivedBy` ends in |
|---|---|---|
| a server, a namespace, a room or a socket | `emit`, `emitWithAck`, `serverSideEmit`, `serverSideEmitWithAck` | the method and the event |
| the same | `send`, `write`, `disconnect`, `disconnectSockets` | the method |
| `socket.io-client` | `io(url)`, `connect(url)` | `connect:<url>` |
| a socket of a client's | `emit`, `emitWithAck`, `send`, `connect`, `open`, `disconnect` | the method, and the event of the first two |

A listener, a room joined or left and an acknowledgement are no effect.

## Objects

What the source declares places an object at `high`: `new Server(port)`, a value
declared `Server` or `Socket`, as a NestJS gateway's are, or what an imported
name holds. The socket a connection hands its listener goes by its name,
`socket`, at `medium`, as `io` and `namespace` do, in a file that reaches the
library, and what `io` emits in any file, since a route is handed it with no
import (`req.io.emit(…)`).

## Known limitations

- **A server read by a key is not placed**: `req.app.get("io").emit(…)`, unless
  a name `io` holds it.

## Install

```bash
pnpm add -D @aburi/effects-socketio
```

## Usage

```ts
import { socketioEffectsPlugin } from "@aburi/effects-socketio"
```

Or by name in `aburi.json`:

```json
{ "effects": ["effects-socketio"] }
```

`aburi init` lists it for a workspace that depends on `socket.io` or
`socket.io-client`.

## See also

- [`docs/design/effect-plugin.md`](../../docs/design/effect-plugin.md)
