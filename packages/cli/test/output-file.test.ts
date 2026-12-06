import { readFileSync } from "node:fs"
import { readdir, readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"
import { errorFrom, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it, vi } from "vitest"
import { CliError, DEFAULT_OUTPUT_DIRNAME, EXIT, OUTPUT_DIR_GITIGNORE } from "../src"
import { pathExists } from "../src/fs-probe"
import { removeOutputFileOpeningWith, writeOutputFileInChunks } from "../src/output-file"
import { runCliIn } from "./run-cli"
import { TYPESCRIPT, writeConfig, writeFileAt } from "./workspace"

const refusing = vi.hoisted(() => ({ gitignores: 0, chunkWrites: 0 }))

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>()
  return {
    ...actual,
    writeSync: (...args: Parameters<typeof actual.writeSync>) => {
      if (refusing.chunkWrites === 0) return actual.writeSync(...args)
      refusing.chunkWrites -= 1
      throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" })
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
  const output = () => ({
    command: "scan" as const,
    artefact: "the IR",
    path: resolve(workspace.root, "out", "aburi.ir.json"),
  })

  it("holds each chunk once it is handed over, and the whole once the producer returns", async () => {
    const { path } = output()
    const seen: string[] = []

    await writeOutputFileInChunks(output(), (write) => {
      for (const chunk of ["{", '"a":', "1}"]) {
        write(chunk)
        seen.push(readFileSync(path, "utf8"))
      }
    })

    expect(seen).toEqual(["{", '{"a":', '{"a":1}'])
    expect(await readFile(path, "utf8")).toBe('{"a":1}')
  })

  it("removes what it wrote and throws what the producer threw", async () => {
    const { path } = output()
    await writeFileAt(workspace.root, "out/aburi.ir.json", "an earlier run's IR\n")
    const thrown = new Error("not representable")

    const error = await errorFrom(Error, () =>
      writeOutputFileInChunks(output(), (write) => {
        write("{")
        throw thrown
      }),
    )

    expect(error).toBe(thrown)
    expect(await pathExists(path)).toBe(false)
  })

  it("names the artefact and the path when a chunk cannot be written", async () => {
    refusing.chunkWrites = 1

    const error = await errorFrom(CliError, () =>
      writeOutputFileInChunks(output(), (write) => write("{}")),
    )

    expect(error.message).toBe(
      `aburi scan could not write the IR to ${output().path}: ENOSPC: no space left on device, write`,
    )
    expect(error.cause).toMatchObject({ code: "ENOSPC" })
  })
})
