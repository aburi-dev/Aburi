import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { socketioEffectsPlugin } from "../src/index"

const workspace = useScratchWorkspace("socketio-effects-diff")

const notifying = (sockets: string) =>
  [
    'import type { Server } from "socket.io"',
    "export function notify(server: Server, room: string) {",
    `  const sockets = ${sockets}`,
    '  sockets.emit("saved", { room })',
    "}",
  ].join("\n")

describe("scan + diff — a message of Socket.IO's", () => {
  it("reports one no longer kept to a room as a logic change", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      { languages: [langTypescriptPlugin], effects: [socketioEffectsPlugin] },
      "src/notify.ts",
      notifying("server.to(room)"),
      notifying("server.compress(true)"),
    )
    expect(diff.symbols).toMatchObject([
      {
        status: "changed",
        delta: {
          logicChanged: true,
          effects: {
            added: [],
            removed: [],
            modified: [{ id: "network.ws", target: "sockets.emit" }],
          },
        },
      },
    ])
  })
})
