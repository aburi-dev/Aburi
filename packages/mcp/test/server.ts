import { readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import { CACHE_DIRNAME } from "@aburi/cli"
import {
  git,
  gitTestEnv,
  type ScratchWorkspace,
  takenFromExtractionCache,
  useScratchWorkspace,
} from "@aburi/test-support"
import { Client } from "@modelcontextprotocol/client"
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv"
import { InMemoryTransport } from "@modelcontextprotocol/server"
import { afterEach, expect } from "vitest"
import { type AburiServer, type AburiServerOptions, createAburiServer } from "../src"
import { outputOf } from "./workspace"

export const ID = "ts:pkgs/api/src/invoice.service.ts#InvoiceService.create"

// Answers every run with the arguments it was given, on stderr.
export const ECHOING_CLI = `process.stderr.write(JSON.stringify(process.argv.slice(2)) + "\\n")
process.exitCode = 1
`

interface Run {
  bin: string
  argv: string[]
  exitCode: number | null
  stderr: string
}

export interface Answer {
  isError: boolean
  text: string
  stderr: string
  structured: { answer: string; scan?: string; components?: string[]; runs: Run[] }
}

export async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Answer> {
  const result = await client.callTool({ name, arguments: args })
  const texts = (result.content as { type: string; text: string }[]).map((block) => block.text)
  return {
    isError: result.isError === true,
    text: texts[0] ?? "",
    stderr: texts.slice(1).join(""),
    structured: result.structuredContent as Answer["structured"],
  }
}

/** The IR the scan a call made wrote. */
export function irOf(answer: Answer): string {
  const [scanned] = answer.structured.runs
  if (scanned === undefined) throw new Error("the call made no scan")
  return join(outputOf(scanned), "aburi.ir.json")
}

/** What validating the structured result against `tool`'s declared output schema says. */
export async function checked(client: Client, tool: string, answer: Answer): Promise<unknown> {
  const { tools } = await client.listTools()
  const declared = tools.find((listed) => listed.name === tool)?.outputSchema
  if (declared === undefined) throw new Error(`${tool} declares no output schema`)
  // The listing may leave `$schema` undefined, which the validator's parameter type refuses.
  const { $schema, ...schema } = declared
  return new AjvJsonSchemaValidator().getValidator(
    $schema === undefined ? schema : { $schema, ...schema },
  )(answer.structured)
}

/** What each scan of the call's runs said it took from the extraction cache, as [taken, files]. */
export function takenFromCache(answer: Answer): [number, number][] {
  return answer.structured.runs.flatMap((run) =>
    takenFromExtractionCache(run.stderr).map((said): [number, number] => [said.taken, said.files]),
  )
}

/** A server `connected` opened, the client talking to it, and the warnings it gave. */
export interface Opened {
  client: Client
  aburi: AburiServer
  warned: string[]
}

export interface ServerUnderTest {
  /** The repository the server answers about. */
  readonly workspace: ScratchWorkspace
  /** Where the CLI run on its own writes, and whatever else a test keeps outside the repository. */
  readonly cli: ScratchWorkspace
  /** What `connected` opened in this test, closed after it unless the test set this to `null`. */
  open: Opened | null
  connected(env?: NodeJS.ProcessEnv, options?: Partial<AburiServerOptions>): Promise<Client>
  /** What the server's own directory holds besides the scans it keeps and the cache its runs share. */
  leftInServer(): Promise<string[]>
  worktrees(): Promise<string[]>
  pidOnceLoaded(): Promise<number>
}

/** A server for each test of the file that calls this, over a repository of the test's own. */
export function useServer(): ServerUnderTest {
  const workspace = useScratchWorkspace("mcp-server")
  const cli = useScratchWorkspace("mcp-cli")

  const server: ServerUnderTest = {
    workspace,
    cli,
    open: null,

    async connected(env = {}, options = {}) {
      const warned: string[] = []
      const aburi = createAburiServer({
        cwd: workspace.root,
        env: { ...gitTestEnv(workspace.root), ...env },
        version: "0.0.0-test",
        warn: (line) => warned.push(line),
        ...options,
      })
      const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
      await aburi.server().connect(serverSide)
      const client = new Client({ name: "test", version: "0.0.0" })
      await client.connect(clientSide)
      server.open = { client, aburi, warned }
      return client
    },

    async leftInServer() {
      return (await readdir(server.open?.aburi.directory ?? "")).filter(
        (name) => !/^scan-\d+$/.test(name) && name !== CACHE_DIRNAME,
      )
    },

    async worktrees() {
      const listed = await git(["worktree", "list", "--porcelain"], workspace.root)
      return listed.split("\n").filter((line) => line.startsWith("worktree "))
    },

    async pidOnceLoaded() {
      const pidFile = join(workspace.root, "hanging.pid")
      await expect
        .poll(() => readFile(pidFile, "utf8").catch(() => ""), { timeout: 20_000 })
        .not.toBe("")
      return Number(await readFile(pidFile, "utf8"))
    },
  }

  afterEach(async () => {
    await server.open?.client.close()
    await server.open?.aburi.close()
    server.open = null
  })

  return server
}
