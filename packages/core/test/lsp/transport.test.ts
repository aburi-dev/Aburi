import { chmod } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { commandSearchOf, spawnStdioServer } from "../../src/lsp"
import { spawnedAs } from "../../src/lsp/transport"

const workspace = useScratchWorkspace("transport")

describe("spawnStdioServer", () => {
  it("reports a command that cannot be started through spawnError, and settles exited", async () => {
    const server = spawnStdioServer("aburi-no-such-lsp-server", [], tmpdir())

    expect(await server.spawnError).toBeInstanceOf(Error)
    expect(await server.exited).toBeNull()
  })

  it("starts a server named by its bare command from the installed commands of the directory it runs in", async () => {
    const windows = process.platform === "win32"
    const name = windows ? "aburi-installed-server.cmd" : "aburi-installed-server"
    await workspace.writeSource(
      join("node_modules/.bin", name),
      windows ? "@exit /b 7\r\n" : "#!/bin/sh\nexit 7\n",
    )
    await chmod(join(workspace.root, "node_modules/.bin", name), 0o755)

    const server = spawnStdioServer(
      "aburi-installed-server",
      [],
      workspace.root,
      commandSearchOf({}),
    )

    expect(await server.spawnError).toBeNull()
    expect(await server.exited).toBe(7)
    server.connection.dispose()
  })

  it("kills a server that outlives its grace period", async () => {
    const server = spawnStdioServer(
      process.execPath,
      ["-e", "setInterval(() => {}, 1000)"],
      tmpdir(),
    )

    await server.killAfter(50)

    expect(await server.exited).toBeNull()
    expect(server.process.signalCode).toBe("SIGKILL")
    server.connection.dispose()
  })
})

describe("spawnedAs", () => {
  it.each<[string, NodeJS.Platform, object]>([
    ["typescript-language-server.cmd", "win32", { shell: true }],
    ["C:\\Users\\me\\AppData\\Roaming\\npm\\PYRIGHT-LANGSERVER.CMD", "win32", { shell: true }],
    ["server.bat", "win32", { shell: true }],
    [
      "C:\\Program Files\\nodejs\\server.cmd",
      "win32",
      { command: '"C:\\Program Files\\nodejs\\server.cmd"', shell: true },
    ],
    ["gopls.exe", "win32", { shell: false }],
    ["gopls", "win32", { shell: false }],
    ["/usr/local/bin/typescript-language-server", "linux", { shell: false }],
    ["/opt/my tools/server.cmd", "linux", { shell: false }],
    ["server.bat", "darwin", { shell: false }],
  ])("spawns %s on %s as %o", (command, os, spawned) => {
    expect(spawnedAs(command, os)).toEqual({ command, ...spawned })
  })
})
