import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { type EffectsRead, effectLine, readEffects } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { socketioEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("socketio-effects")

interface Read extends Pick<EffectsRead, "declined"> {
  readonly effects: readonly string[]
}

async function read(files: Record<string, readonly string[]>, id: string): Promise<Read> {
  const lineup = { languages: [langTypescriptPlugin], effects: [socketioEffectsPlugin] }
  const { effects, declined } = await readEffects(workspace, lineup, files, id)
  return { effects: effects.map(effectLine), declined }
}

/** What a function with `body` does, beside what `header` imports and makes. */
const readBody = (header: readonly string[], ...body: readonly string[]): Promise<Read> =>
  read(
    {
      "src/a.ts": [
        ...header,
        "export async function run(id: string, input: Input) {",
        ...body,
        "}",
      ],
    },
    "ts:src/a.ts#run",
  )

const SERVER = ['import { Server } from "socket.io"', "const io = new Server(3000)"]

describe("scan — a message of Socket.IO's", () => {
  it.each<[string, readonly string[], readonly string[], readonly string[]]>([
    [
      "to every socket of a server's",
      SERVER,
      ['io.emit("saved", { id, by: { name: id } })'],
      ["network.ws io.emit emit:saved high by.name id"],
    ],
    [
      "to a room, and past one",
      SERVER,
      ['io.to(id).except("muted").emit("saved")'],
      ["network.ws io.to.except.emit emit:saved high except to"],
    ],
    [
      "to a namespace that a name holds",
      [...SERVER, 'const admin = io.of("/admin")'],
      ['admin.emit("saved")'],
      ["network.ws admin.emit emit:saved high of"],
    ],
    [
      "that waits to be answered",
      SERVER,
      ['await io.timeout(10).emitWithAck("ask", { id })'],
      ["network.ws io.timeout.emitWithAck emitWithAck:ask high id timeout"],
    ],
    [
      "whose event the source does not name",
      SERVER,
      ["io.emit(id)"],
      ["network.ws io.emit emit:* high"],
    ],
    [
      "that ends a room's connections",
      SERVER,
      ["io.in(id).disconnectSockets(true)"],
      ["network.ws io.in.disconnectSockets disconnectSockets high * in"],
    ],
    [
      "that carries what the source does not spell",
      SERVER,
      ['io.emit("saved", input, { id })', "io.send({ id })"],
      ["network.ws io.emit emit:saved high * id", "network.ws io.send send high id"],
    ],
    [
      "and nothing a server listens for, or keeps of its rooms",
      SERVER,
      ['io.on("connection", input.handler)', "io.in(id).socketsJoin(id)"],
      [],
    ],
    [
      "of a client's, and its connection",
      ['import { io as connect } from "socket.io-client"'],
      [
        'const client = connect("https://example.com", { auth: { token: id } })',
        'client.emit("hello", { id })',
      ],
      [
        "network.ws connect connect:https://example.com high auth.token",
        "network.ws client.emit emit:hello high id",
      ],
    ],
  ])("reads one %s", async (_label, header, body, effects) => {
    expect(await readBody(header, ...body)).toEqual({ effects, declined: [] })
  })

  it("takes the socket a connection hands its listener by its name", async () => {
    const files = {
      "src/a.ts": [
        ...SERVER,
        "export function listen() {",
        '  io.on("connection", (socket) => {',
        '    socket.join("lobby")',
        '    socket.broadcast.emit("joined", { id: socket.id })',
        "  })",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#listen")).toEqual({
      effects: ["network.ws socket.broadcast.emit emit:joined medium broadcast id"],
      declined: [],
    })
  })

  it("knows a gateway's server and its sockets by their types", async () => {
    const files = {
      "src/a.ts": [
        'import { WebSocketGateway, WebSocketServer } from "@nestjs/websockets"',
        'import type { Server, Socket } from "socket.io"',
        "@WebSocketGateway()",
        "export class Chat {",
        "  @WebSocketServer() private readonly all: Server",
        "  handle(client: Socket, body: Body) {",
        '    client.emit("received", { body })',
        '    this.all.to(body.room).emit("message", { body })',
        "  }",
        "}",
      ],
    }
    expect(await read(files, "ts:src/a.ts#Chat.handle")).toEqual({
      effects: [
        "network.ws client.emit emit:received high body",
        "network.ws this.all.to.emit emit:message high body to",
      ],
      declined: [],
    })
  })

  it("takes a server a route is handed as `io`, and no other emitter, with no import", async () => {
    const body = [
      'input.io.emit("changed")',
      'input.bus.emit("changed")',
      'input.io.write("text")',
      "input.io.send(id)",
    ]
    expect(await readBody([], ...body)).toEqual({
      effects: ["network.ws input.io.emit emit:changed medium"],
      declined: [],
    })
  })
})
