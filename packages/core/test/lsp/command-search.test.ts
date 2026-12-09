import { chmod, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { commandSearchOf, findCommand, serverCommandSearch } from "../../src/lsp"

const workspace = useScratchWorkspace("command-search")

/** A file at `rel` under the scratch root, with `mode`. */
async function writeFileWithMode(rel: string, mode: number): Promise<string> {
  await workspace.writeSource(rel, "")
  const path = join(workspace.root, rel)
  await chmod(path, mode)
  return path
}

describe("commandSearchOf", () => {
  it.each<[string, NodeJS.ProcessEnv, NodeJS.Platform, object]>([
    [
      "PATH's directories, empty entries left out, and the bare name elsewhere than Windows",
      { PATH: "/usr/bin::/opt/bin", PATHEXT: ".EXE" },
      "linux",
      { directories: ["/usr/bin", "/opt/bin"], extensions: [""], executeBit: true },
    ],
    [
      "Windows' Path whatever its case, a quoted directory unquoted, and PATHEXT's endings",
      { Path: 'C:\\bin;"C:\\a;b";', PathExt: ".EXE;.CMD" },
      "win32",
      { directories: ["C:\\bin", "C:\\a;b"], extensions: [".EXE", ".CMD"], executeBit: false },
    ],
    [
      "Windows' default endings where PATHEXT is unset",
      {},
      "win32",
      { directories: [], extensions: [".COM", ".EXE", ".BAT", ".CMD"], executeBit: false },
    ],
  ])("reads %s", (_case, env, os, search) => {
    expect(commandSearchOf(env, os)).toEqual(search)
  })
})

describe("findCommand", () => {
  const posix = (...directories: string[]) => ({
    directories,
    extensions: [""],
    executeBit: true,
  })
  const windows = (...directories: string[]) => ({
    directories,
    extensions: [".exe", ".cmd"],
    executeBit: false,
  })

  it("takes the first directory that holds the command", async () => {
    await writeFileWithMode("first/server", 0o755)
    const second = await writeFileWithMode("second/server", 0o755)

    expect(
      findCommand("server", posix(join(workspace.root, "missing"), join(workspace.root, "second"))),
    ).toBe(second)
    expect(
      findCommand("server", posix(join(workspace.root, "first"), join(workspace.root, "second"))),
    ).toBe(join(workspace.root, "first", "server"))
  })

  it("passes over a directory named like the command", async () => {
    await mkdir(join(workspace.root, "first/server"), { recursive: true })
    const file = await writeFileWithMode("second/server", 0o755)

    expect(
      findCommand("server", posix(join(workspace.root, "first"), join(workspace.root, "second"))),
    ).toBe(file)
  })

  it.runIf(process.platform !== "win32")(
    "passes over a file it may not run where a file needs the execute permission",
    async () => {
      await writeFileWithMode("bin/server", 0o644)

      expect(findCommand("server", posix(join(workspace.root, "bin")))).toBeNull()
      expect(findCommand("server", windows(join(workspace.root, "bin")))).toBeNull()
    },
  )

  it("finds a command with one of Windows' endings, and one that already carries it", async () => {
    const shim = await writeFileWithMode("bin/server.cmd", 0o644)
    const exe = await writeFileWithMode("bin/gopls.exe", 0o644)

    expect(findCommand("server", windows(join(workspace.root, "bin")))).toBe(shim)
    expect(findCommand("gopls.exe", windows(join(workspace.root, "bin")))).toBe(exe)
    expect(findCommand("server", posix(join(workspace.root, "bin")))).toBeNull()
  })

  it("does not look a path up", async () => {
    await writeFileWithMode("bin/server", 0o755)

    expect(findCommand("./server", posix(join(workspace.root, "bin")))).toBeNull()
    expect(findCommand(join(workspace.root, "bin/server"), posix())).toBeNull()
  })
})

describe("serverCommandSearch", () => {
  it("looks among the workspace root's installed commands before PATH's directories", async () => {
    await writeFileWithMode("tools/server", 0o755)
    const installed = await writeFileWithMode("node_modules/.bin/server", 0o755)
    const search = {
      directories: [join(workspace.root, "tools")],
      extensions: [""],
      executeBit: true,
    }

    expect(findCommand("server", serverCommandSearch(workspace.root, search))).toBe(installed)
  })
})
