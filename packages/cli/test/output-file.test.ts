import { readdirSync, readFileSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it, vi } from "vitest"
import { CliError, DEFAULT_OUTPUT_DIRNAME, EXIT, OUTPUT_DIR_GITIGNORE } from "../src"
import { pathExists } from "../src/fs-probe"
import {
  removeOutputFileOpeningWith,
  writeOutputDirectory,
  writeOutputFileInChunks,
} from "../src/output-file"
import { runCliIn } from "./run-cli"
import { listTree, TYPESCRIPT, writeConfig, writeFileAt } from "./workspace"

const refusing = vi.hoisted(() => ({
  gitignores: 0,
  chunkWrite: { after: Number.POSITIVE_INFINITY },
  /** A path no rename may put anything at, once. */
  renameTo: null as string | null,
  /** How many removals of a directory moved aside, named as staging is, fail. */
  asideRemovals: 0,
}))

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return {
    ...actual,
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      if (typeof args[0] === "number" && refusing.chunkWrite.after-- === 0) {
        throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
      }
      return actual.writeFileSync(...args)
    },
  }
})

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>()
  return {
    ...actual,
    writeFile: (...args: Parameters<typeof actual.writeFile>) => {
      if (refusing.gitignores === 0 || !String(args[0]).endsWith(".gitignore")) {
        return actual.writeFile(...args)
      }
      refusing.gitignores -= 1
      return Promise.reject(
        Object.assign(new Error(`EACCES: permission denied, open '${String(args[0])}'`), {
          code: "EACCES",
        }),
      )
    },
    rename: (from: string, to: string) => {
      if (to !== refusing.renameTo) return actual.rename(from, to)
      refusing.renameTo = null
      return Promise.reject(
        Object.assign(new Error(`EPERM: operation not permitted, rename '${from}' -> '${to}'`), {
          code: "EPERM",
        }),
      )
    },
    rm: (...args: Parameters<typeof actual.rm>) => {
      const [path] = args
      if (refusing.asideRemovals === 0 || !/[\\/]\.graph\.[^\\/]+\.partial$/.test(String(path))) {
        return actual.rm(...args)
      }
      refusing.asideRemovals -= 1
      return Promise.reject(
        Object.assign(new Error(`EBUSY: resource busy or locked, rmdir '${String(path)}'`), {
          code: "EBUSY",
        }),
      )
    },
    open: async (path: string, flags?: string) => {
      if (flags !== undefined) return actual.open(path, flags)
      const handle = await actual.open(path)
      return {
        read: (buffer: Buffer, offset: number, length: number, position: number) =>
          handle.read(buffer, offset, Math.min(length, 3), position),
        close: () => handle.close(),
      }
    },
  }
})

const workspace = useScratchWorkspace("output-file")

describe("a file removed by its first line, on a filesystem that reads a few bytes at a time", () => {
  it.each([
    ["removes one that opens with that line", "# Component: beta\n\n**Name**: beta\n", []],
    ["keeps one whose first line goes on past it", "# Component: beta extra notes\n", ["beta.md"]],
  ])("%s", async (_, contents, left) => {
    const path = resolve(workspace.root, "beta.md")
    await writeFile(path, contents, "utf8")

    await removeOutputFileOpeningWith(
      { command: "scan", artefact: "the Markdown for component beta", path },
      "# Component: beta",
    )

    expect(await readdir(workspace.root)).toEqual(left)
  })
})

describe("the default output directory, when its .gitignore cannot be written", () => {
  it("ends the run and takes the directory back, so the next run that creates it ignores it", async () => {
    await writeConfig(workspace.root, TYPESCRIPT)
    await writeFileAt(workspace.root, "src/a.ts", "export function alpha() { return 1 }\n")
    const directory = resolve(workspace.root, DEFAULT_OUTPUT_DIRNAME)
    refusing.gitignores = 1

    const refused = await runCliIn(workspace.root, ["scan"])

    expect(refused.code).toBe(EXIT.RUNTIME)
    expect(refused.stderr).toContain(
      `aburi scan could not write the output directory's .gitignore to ${resolve(directory, ".gitignore")}: EACCES`,
    )
    expect(await pathExists(directory)).toBe(false)

    expect((await runCliIn(workspace.root, ["scan"])).code).toBe(EXIT.SUCCESS)
    expect(await readFile(resolve(directory, ".gitignore"), "utf8")).toBe(OUTPUT_DIR_GITIGNORE)
  })
})

describe("a file written in chunks", () => {
  const EARLIER = "an earlier run's IR\n"
  const directory = () => resolve(workspace.root, "out")
  const output = () => ({
    command: "scan" as const,
    artefact: "the IR",
    path: resolve(directory(), "aburi.ir.json"),
  })
  const besideIt = async () =>
    (await readdir(directory())).filter((name) => name !== "aburi.ir.json")

  it("writes each chunk as it is handed over, and puts the whole in place once the producer returns", async () => {
    const { path } = output()
    await writeFileAt(workspace.root, "out/aburi.ir.json", EARLIER)
    const seen: { beside: string; inPlace: string }[] = []

    await writeOutputFileInChunks(output(), (write) => {
      for (const chunk of ["{", '"a":', "1}"]) {
        write(chunk)
        const [staging = ""] = readdirSync(directory()).filter((name) => name !== "aburi.ir.json")
        seen.push({
          beside: readFileSync(resolve(directory(), staging), "utf8"),
          inPlace: readFileSync(path, "utf8"),
        })
      }
    })

    expect(seen).toEqual([
      { beside: "{", inPlace: EARLIER },
      { beside: '{"a":', inPlace: EARLIER },
      { beside: '{"a":1}', inPlace: EARLIER },
    ])
    expect(await readFile(path, "utf8")).toBe('{"a":1}')
    expect(await besideIt()).toEqual([])
  })

  it("leaves the earlier file as it was, and nothing beside it, and throws what the producer threw", async () => {
    await writeFileAt(workspace.root, "out/aburi.ir.json", EARLIER)
    const thrown = new Error("not representable")

    const error = await errorFrom(Error, () =>
      writeOutputFileInChunks(output(), (write) => {
        write("{")
        throw thrown
      }),
    )

    expect(error).toBe(thrown)
    expect(await readFile(output().path, "utf8")).toBe(EARLIER)
    expect(await besideIt()).toEqual([])
  })

  it.each([
    ["first", 0],
    ["second", 1],
  ])(
    "names the artefact and the path when the %s chunk cannot be written, and leaves the earlier file as it was",
    async (_, after) => {
      await writeFileAt(workspace.root, "out/aburi.ir.json", EARLIER)
      refusing.chunkWrite.after = after

      const error = await errorFrom(CliError, () =>
        writeOutputFileInChunks(output(), (write) => {
          write("{")
          write("}")
        }),
      )

      expect(error.message).toBe(
        `aburi scan could not write the IR to ${output().path}: ENOSPC: no space left on device, write`,
      )
      expect(error.cause).toMatchObject({ code: "ENOSPC" })
      expect(await readFile(output().path, "utf8")).toBe(EARLIER)
      expect(await besideIt()).toEqual([])
    },
  )
})

describe("a directory of outputs, written whole", () => {
  const output = () => ({
    command: "scan" as const,
    artefact: "the graph view",
    path: resolve(workspace.root, "graph"),
  })
  const warnings: string[] = []
  const warn = (message: string) => {
    warnings.push(message)
  }

  async function writeEarlierView(): Promise<void> {
    await writeOutputDirectory(output(), [{ path: "index.html", contents: "earlier" }], warn)
    warnings.length = 0
  }

  it("keeps the earlier directory, and no half-written one, when a file cannot be written", async () => {
    await writeEarlierView()

    const error = await errorFrom(CliError, () =>
      writeOutputDirectory(
        output(),
        [
          { path: "data", contents: "a file" },
          { path: "data/chunks/0.js", contents: "under the file" },
        ],
        warn,
      ),
    )

    expect(error.message).toMatch(/^aburi scan could not write the graph view to .*graph: /)
    expect(await listTree(workspace.root)).toEqual(["graph", "graph/index.html"])
  })

  it("rethrows what the files throw as it is, keeping the earlier directory", async () => {
    await writeEarlierView()
    const failure = new Error("projection failed")
    function* files() {
      yield { path: "index.html", contents: "later" }
      throw failure
    }

    await expect(writeOutputDirectory(output(), files(), warn)).rejects.toBe(failure)
    expect(await readFile(resolve(workspace.root, "graph/index.html"), "utf8")).toBe("earlier")
    expect(await listTree(workspace.root)).toEqual(["graph", "graph/index.html"])
  })

  it("puts the earlier directory back when the new one cannot take its place", async () => {
    await writeEarlierView()
    // The earlier directory is moved aside first; the refusal falls on the rename that follows.
    refusing.renameTo = output().path

    const error = await errorFrom(CliError, () =>
      writeOutputDirectory(output(), [{ path: "index.html", contents: "later" }], warn),
    )

    expect(error.message).toContain(
      `aburi scan could not write the graph view to ${output().path}: EPERM: operation not permitted, rename `,
    )
    expect(await readFile(resolve(workspace.root, "graph/index.html"), "utf8")).toBe("earlier")
    expect(await listTree(workspace.root)).toEqual(["graph", "graph/index.html"])
  })

  it("leaves the earlier directory where it was moved, and says so, when it will not go", async () => {
    await writeEarlierView()
    refusing.asideRemovals = 1

    await writeOutputDirectory(output(), [{ path: "index.html", contents: "later" }], warn)

    expect(await readFile(resolve(workspace.root, "graph/index.html"), "utf8")).toBe("later")
    const [aside = ""] = (await readdir(workspace.root)).filter((name) => name !== "graph")
    expect(aside).toMatch(/^\.graph\..+\.partial$/)
    expect(await readFile(resolve(workspace.root, aside, "index.html"), "utf8")).toBe("earlier")
    expect(warnings).toEqual([
      `⚠ aburi scan wrote the graph view to ${output().path}, but could not remove the earlier one, moved aside to ${resolve(workspace.root, aside)}: EBUSY: resource busy or locked, rmdir '${resolve(workspace.root, aside)}'. Remove that directory.`,
    ])
  })
})
