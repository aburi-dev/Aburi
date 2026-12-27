import { mkdtempSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  CACHE_DIRNAME,
  COMPONENTS_DIRNAME,
  DIFF_JSON_FILENAME,
  DIFF_MD_FILENAME,
  IR_JSON_FILENAME,
  WORKSPACE_MD_FILENAME,
} from "@aburi/cli"
import type { DiffResult, IR, SliceRecord, SymbolChange } from "@aburi/types"
import { type CallToolResult, McpServer } from "@modelcontextprotocol/server"
import { z } from "zod"
import { type AburiRun, runAburi } from "./aburi-run"
import { codeOf, isMissing, messageOf } from "./errors"
import { removeLeftovers } from "./leftovers"

export interface AburiServerOptions {
  /** Where every run starts, so the workspace the server answers about. */
  readonly cwd: string
  /** Given to every run as `--config`. */
  readonly configPath?: string
  readonly env?: NodeJS.ProcessEnv
  readonly version: string
  /** Told what the server could not remove, a line at a time; stderr by default. */
  readonly warn?: (line: string) => void
}

export interface AburiServer {
  /** A protocol server for one connection. Every one answers from the same scans. */
  server(): McpServer
  /** The directory every scan and report is written in. */
  readonly directory: string
  /** Ends the runs still going and removes the directory. */
  close(): Promise<void>
}

interface Scan {
  readonly id: string
  readonly directory: string
  readonly components: readonly string[]
  /** The run that wrote it, quoted when a page it should hold is not there. */
  readonly run: AburiRun
  /** Whether a call asked for it or named it since, rather than a question having scanned for itself. */
  readonly asked: boolean
}

/** A scan a call answers from, and the runs the call made: none when it named the scan. */
type Found = { readonly scan: Scan; readonly runs: readonly AburiRun[] }

const SCAN_ID = /^scan-([1-9][0-9]*)$/

/** How many scans the server holds on disk; each is an IR and its pages, tens of megabytes at most. */
export const SCANS_KEPT = 10

/** The exit codes of a scan or a diff that wrote its answer: `3` withdrew a file or tripped a gate. */
const ANSWERED = new Set([0, 3])

// A glob as wide as `*` would otherwise bring back the page of every Symbol in the workspace.
const EXPLAIN_MAX_BYTES = 65_536

const RUN = z.object({
  bin: z.string().describe("The aburi CLI it started: the workspace's own, or the server's"),
  argv: z.array(z.string()).describe("The arguments `aburi` was run with"),
  exitCode: z.number().int().nullable().describe("Its exit code; null when a signal ended it"),
  stderr: z.string().describe("What it wrote on stderr"),
})

const ANSWER = {
  answer: z
    .string()
    .describe(
      "The answer: the text the first content block holds; empty when the call failed, and the first content block says why",
    ),
  runs: z.array(RUN).describe("The runs of the aburi CLI this call made, in order"),
}

const SCAN_INPUT = z
  .string()
  .optional()
  .describe(
    "The id of an earlier scan to answer from (scan-1, scan-2, ...). Without it the tool scans the working tree first.",
  )

const SCAN_READ = z
  .string()
  .optional()
  .describe("The id of the scan the answer is from; absent when the call failed before it had one")

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const

export function createAburiServer(options: AburiServerOptions): AburiServer {
  const directory = mkdtempSync(join(tmpdir(), "aburi-mcp-"))
  const cache = join(directory, CACHE_DIRNAME)
  const env = options.env ?? process.env
  const warn = options.warn ?? ((line: string) => process.stderr.write(`aburi-mcp: ${line}\n`))
  const config = options.configPath === undefined ? [] : ["--config", options.configPath]
  /** Least recently used first. */
  const scans = new Map<string, Scan>()
  let made = 0
  const stopping = new AbortController()
  let diffs = 0
  let queue: Promise<unknown> = Promise.resolve()

  // Each run sizes its work as the only one on the machine, and scan ids follow the calls.
  const serially = (task: () => Promise<CallToolResult>): Promise<CallToolResult> => {
    // A run that cannot start rejects, and the SDK would answer for it with no structured result.
    const next = queue.then(task).catch((error: unknown) => refused(messageOf(error)))
    queue = next
    return next
  }

  const remove = (path: string): Promise<void> =>
    rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(
      (error: unknown) => warn(`could not remove ${path}: ${messageOf(error)}`),
    )

  let linkRefused = false

  // A run keeps its extraction cache in its output directory, so each one's is a link to the
  // server's, and a run takes what an earlier one extracted. One the link fails for keeps its own.
  // A temporary-files cleaner may take the cache during a long session, and a removal that failed
  // may leave the directory of a scan whose id the next scan takes.
  const outputDirectory = async (name: string): Promise<string> => {
    const output = join(directory, name)
    await mkdir(cache, { recursive: true })
    await mkdir(output, { recursive: true })
    const link = join(output, CACHE_DIRNAME)
    await symlink(cache, link, "junction").catch((error: unknown) => {
      if (codeOf(error) === "EEXIST" || linkRefused) return
      linkRefused = true
      warn(
        `runs keep an extraction cache of their own: could not link ${link} to ${cache}: ${messageOf(error)}`,
      )
    })
    return output
  }

  const run = async (argv: readonly string[], signal: AbortSignal): Promise<AburiRun> => {
    // Its temporary files, a diff's base worktree among them, go where the server finds what a
    // run killed before its own cleanup left.
    const temporary = await mkdtemp(join(directory, "run-"))
    try {
      return await runAburi(argv, {
        cwd: options.cwd,
        env: { ...env, TMPDIR: temporary, TEMP: temporary, TMP: temporary },
        signal: AbortSignal.any([signal, stopping.signal]),
      })
    } finally {
      for (const problem of await removeLeftovers(temporary, options.cwd, env)) warn(problem)
    }
  }

  const scanTree = async (signal: AbortSignal, asked: boolean): Promise<Scan | CallToolResult> => {
    // Calls run one at a time, so no other scan takes this id first. A diff of two scans names
    // their IRs in its title, which then shows the ids the agent passed.
    const id = `scan-${made + 1}`
    const output = await outputDirectory(id)
    let kept = false
    try {
      const scanned = await run(
        ["scan", "--output-dir", output, "--format", "both", ...config],
        signal,
      )
      const read = await componentsOf(scanned, output, signal)
      if (!("components" in read)) return unanswered(scanned, { lack: read.lack })
      const scan: Scan = {
        id,
        directory: output,
        components: read.components,
        run: scanned,
        asked,
      }
      scans.set(id, scan)
      made += 1
      kept = true
      await dropScansBeyondKept(id)
      return scan
    } finally {
      if (!kept) await remove(output)
    }
  }

  // A scan no call has asked for or named is the likeliest never to be named: it answered the one
  // question it was made for.
  const dropScansBeyondKept = async (newest: string): Promise<void> => {
    while (scans.size > SCANS_KEPT) {
      const others = [...scans.values()].filter(({ id }) => id !== newest)
      const dropped = others.find(({ asked }) => !asked) ?? others[0]
      if (dropped === undefined) return
      scans.delete(dropped.id)
      await remove(dropped.directory)
    }
  }

  const named = (id: string): Scan | string => {
    const scan = scans.get(id)
    if (scan !== undefined) {
      const used = { ...scan, asked: true }
      scans.delete(id)
      scans.set(id, used)
      return used
    }
    const kept = [...scans.values()].sort((a, b) => scanNumber(a.id) - scanNumber(b.id))
    const held = kept.map((each) => each.id).join(", ")
    if (made === 0) {
      return `No scan is named "${id}": this server has made none. Name no scan to scan the working tree.`
    }
    const number = scanNumber(id)
    return number >= 1 && number <= made
      ? `${id} was removed to save space: this server keeps ${SCANS_KEPT} scans. Scan again, or name one it holds: ${held}.`
      : `No scan is named "${id}": this server holds ${held}.`
  }

  /** The scan a call names, or a new one, with the run that made it when it is new. */
  const scanFor = async (
    id: string | undefined,
    signal: AbortSignal,
  ): Promise<Found | CallToolResult> => {
    if (id === undefined) {
      const scan = await scanTree(signal, false)
      return "content" in scan ? scan : { scan, runs: [scan.run] }
    }
    const scan = named(id)
    return typeof scan === "string" ? refused(scan) : { scan, runs: [] }
  }

  const pageOf = async (found: Found, rel: string): Promise<CallToolResult> => {
    const page = await readAnswer(found.scan.directory, rel)
    return "lack" in page
      ? unanswered(found.scan.run, { runs: found.runs, scan: found.scan.id, lack: page.lack })
      : answered(page.text, found.runs, { scan: found.scan.id })
  }

  const register = (server: McpServer): McpServer => {
    server.registerTool(
      "scan",
      {
        title: "Scan the working tree",
        description:
          "Runs `aburi scan` over the working tree and answers with its census lines. The scan's id names it to `workspace`, `component`, `explain` and `diff`, so several questions can be asked of one scan.",
        inputSchema: z.object({}),
        outputSchema: z.object({
          ...ANSWER,
          scan: z.string().optional().describe("The scan's id; absent when the scan failed"),
          components: z
            .array(z.string())
            .optional()
            .describe("The ids of the scan's Components; absent when the scan failed"),
        }),
        annotations: READ_ONLY,
      },
      (_input, ctx) =>
        serially(async () => {
          const scan = await scanTree(ctx.mcpReq.signal, true)
          if ("content" in scan) return scan
          return answered(censusOf(scan.run.stdout), [scan.run], {
            scan: scan.id,
            components: [...scan.components],
          })
        }),
    )

    server.registerTool(
      "workspace",
      {
        title: "Describe the workspace",
        description:
          "The workspace overview `aburi scan` writes as workspace.md: its Components, the dependencies between them and the effects they reach.",
        inputSchema: z.object({ scan: SCAN_INPUT }),
        outputSchema: z.object({ ...ANSWER, scan: SCAN_READ }),
        annotations: READ_ONLY,
      },
      ({ scan }, ctx) =>
        serially(async () => {
          const found = await scanFor(scan, ctx.mcpReq.signal)
          if ("content" in found) return found
          return pageOf(found, WORKSPACE_MD_FILENAME)
        }),
    )

    server.registerTool(
      "component",
      {
        title: "Describe one Component",
        description:
          "The page `aburi scan` writes for one Component: its public API, its Symbols with their rules and calls, and the effects they reach.",
        inputSchema: z.object({
          id: z.string().describe("The Component's id, as `scan` lists them"),
          scan: SCAN_INPUT,
        }),
        outputSchema: z.object({ ...ANSWER, scan: SCAN_READ }),
        annotations: READ_ONLY,
      },
      ({ id, scan }, ctx) =>
        serially(async () => {
          const found = await scanFor(scan, ctx.mcpReq.signal)
          if ("content" in found) return found
          if (!found.scan.components.includes(id)) {
            return refused(
              `${found.scan.id} holds no component "${id}"; it holds ${found.scan.components.join(", ") || "none"}.`,
              { runs: found.runs, scan: found.scan.id },
            )
          }
          return pageOf(found, join(COMPONENTS_DIRNAME, `${id}.md`))
        }),
    )

    server.registerTool(
      "explain",
      {
        title: "Explain a Symbol, a file, a glob or a name",
        description: `Runs \`aburi explain\`: a full Symbol id (ts:src/a.ts#Service.create) answers with that Symbol, a file path with every Symbol in the file, a pattern holding \`*\` or \`?\` (*Service.create*) with every Symbol whose whole qualified name it spells, and any other text with the Symbol of that qualified name or, when there is none, the one whose name holds it, or with the candidates when several do. A file's or a glob's answer keeps its Symbols in order within maxBytes (${EXPLAIN_MAX_BYTES} unless given), under a note saying how many are shown.`,
        inputSchema: z.object({
          target: z
            .string()
            .describe(
              "A full Symbol id, a file path, a glob over qualified names (* for any run, ? for one character), or a qualified name or part of one",
            ),
          scan: SCAN_INPUT,
          maxBytes: z
            .number()
            .int()
            .positive()
            .optional()
            .describe(
              `Cap the answer for a file or a glob at this many bytes (default ${EXPLAIN_MAX_BYTES}), as --max-bytes does`,
            ),
        }),
        outputSchema: z.object({ ...ANSWER, scan: SCAN_READ }),
        annotations: READ_ONLY,
      },
      ({ target, scan, maxBytes = EXPLAIN_MAX_BYTES }, ctx) =>
        serially(async () => {
          const found = await scanFor(scan, ctx.mcpReq.signal)
          if ("content" in found) return found
          const explain = (cap: readonly string[]) =>
            run(
              [
                "explain",
                "--ir",
                join(found.scan.directory, IR_JSON_FILENAME),
                ...cap,
                ...config,
                "--",
                target,
              ],
              ctx.mcpReq.signal,
            ).catch(messageOf)
          const runs = [...found.runs]
          let explained = await explain(["--max-bytes", String(maxBytes)])
          // A workspace CLI from before explain took --max-bytes answers, uncapped, without it.
          if (typeof explained !== "string" && refusesMaxBytes(explained)) {
            runs.push(explained)
            explained = await explain([])
          }
          if (typeof explained === "string") {
            return refused(explained, { runs, scan: found.scan.id })
          }
          runs.push(explained)
          if (explained.exitCode === null || explained.stdout.length === 0) {
            return unanswered(explained, { runs, scan: found.scan.id })
          }
          return answered(explained.stdout, runs, { scan: found.scan.id })
        }),
    )

    server.registerTool(
      "diff",
      {
        title: "Report what a change did",
        description:
          "Runs `aburi diff` and answers with its report: the Symbols added, removed, moved and changed, grouped into Slices along the call graph. Compare two git refs with `refspec` (a head naming the commit checked out is read from the working tree, so HEAD..HEAD is what the uncommitted edits did; any other head is read as committed), or two scans or IR files with `base` and `head`.",
        inputSchema: z.object({
          refspec: z
            .string()
            .optional()
            .describe(
              "<base>..<head>, as `aburi diff` takes it, or <base>...<head> to compare the head with the merge base of the two, as a GitHub compare URL does",
            ),
          base: z.string().optional().describe("A scan's id or an IR file, with `head`"),
          head: z.string().optional().describe("A scan's id or an IR file, with `base`"),
          baseConfig: z
            .string()
            .optional()
            .describe(
              "With `refspec`, the config the base scan reads in place of the head's (--base-config): `base` for the base revision's own copy, or a config file",
            ),
          format: z
            .enum(["markdown", "json"])
            .optional()
            .describe("diff.md (the default) or diff.json"),
          failOn: z
            .array(z.string())
            .optional()
            .describe(
              "--fail-on values, such as removed, route-removed or changed:>10. Without them the config's diff.failOn applies.",
            ),
          failOnScope: z
            .enum(["all", "non-test", "exported", "non-test,exported"])
            .optional()
            .describe("--fail-on-scope. Without it the config's diff.failOnScope applies."),
          maxBytes: z
            .number()
            .int()
            .positive()
            .optional()
            .describe(
              "Cap diff.md at this many bytes. The uncapped report a capped one points to is not returned: ask again without maxBytes, or for the JSON, to read every change.",
            ),
          symbol: z
            .string()
            .optional()
            .describe("A Symbol id: answer with the Slice holding it and its members' changes"),
        }),
        outputSchema: z.object(ANSWER),
        annotations: READ_ONLY,
      },
      (input, ctx) =>
        serially(async () => {
          const sides: string[] = []
          for (const flag of ["base", "head"] as const) {
            const side = input[flag]
            if (side === undefined) continue
            if (!SCAN_ID.test(side)) {
              sides.push(`--${flag}`, side)
              continue
            }
            const scan = named(side)
            if (typeof scan === "string") return refused(scan)
            sides.push(`--${flag}`, join(scan.directory, IR_JSON_FILENAME))
          }
          diffs += 1
          const output = await outputDirectory(`diff-${diffs}`)
          try {
            const diffed = await run(
              [
                "diff",
                ...sides,
                "--output-dir",
                output,
                "--format",
                "both",
                ...(input.failOn ?? []).flatMap((value) => ["--fail-on", value]),
                ...(input.failOnScope === undefined ? [] : ["--fail-on-scope", input.failOnScope]),
                ...(input.maxBytes === undefined ? [] : ["--max-bytes", String(input.maxBytes)]),
                ...(input.baseConfig === undefined ? [] : ["--base-config", input.baseConfig]),
                ...config,
                ...(input.refspec === undefined ? [] : ["--", input.refspec]),
              ],
              ctx.mcpReq.signal,
            )
            if (!wroteAnswer(diffed)) return unanswered(diffed)
            const json = await readAnswer(output, DIFF_JSON_FILENAME)
            if ("lack" in json) return unanswered(diffed, { lack: json.lack })
            if (input.symbol !== undefined) {
              let slice: ReturnType<typeof sliceHolding>
              try {
                slice = sliceHolding(JSON.parse(json.text) as DiffResult, input.symbol)
              } catch (error) {
                return unanswered(diffed, {
                  lack: `${DIFF_JSON_FILENAME} is not a diff: ${messageOf(error)}`,
                })
              }
              if (slice === null) {
                return refused(`No Slice of this diff holds "${input.symbol}".`, { runs: [diffed] })
              }
              return answered(`${JSON.stringify(slice, null, 2)}\n`, [diffed], {})
            }
            const report =
              input.format === "json" ? json : await readAnswer(output, DIFF_MD_FILENAME)
            if ("lack" in report) return unanswered(diffed, { lack: report.lack })
            return answered(report.text, [diffed], {})
          } finally {
            await remove(output)
          }
        }),
    )

    return server
  }

  return {
    server: () => register(new McpServer({ name: "aburi", version: options.version })),
    directory,
    async close() {
      stopping.abort()
      await queue
      await remove(directory)
    },
  }
}

/** The number a scan's id counts it by; `NaN` for a word that is no scan's id. */
function scanNumber(id: string): number {
  return Number(SCAN_ID.exec(id)?.[1])
}

/** The ids of the Components a scan wrote, or what keeps the run from being an answer. */
async function componentsOf(
  scanned: AburiRun,
  output: string,
  signal: AbortSignal,
): Promise<{ readonly components: string[] } | { readonly lack?: string }> {
  // The call a cancelled run served has ended, so even a whole IR is given no id.
  if (signal.aborted || !wroteAnswer(scanned)) return {}
  const ir = await readAnswer(output, IR_JSON_FILENAME)
  if ("lack" in ir) return ir
  try {
    return { components: (JSON.parse(ir.text) as IR).components.map((component) => component.id) }
  } catch (error) {
    return { lack: `${IR_JSON_FILENAME} is not an IR: ${messageOf(error)}` }
  }
}

function wroteAnswer(run: AburiRun): boolean {
  return run.exitCode !== null && ANSWERED.has(run.exitCode)
}

/** `rel` is named relative to the run's output directory, which the server removes. */
async function readAnswer(
  directory: string,
  rel: string,
): Promise<{ text: string } | { lack: string }> {
  try {
    return { text: await readFile(join(directory, rel), "utf8") }
  } catch (error) {
    return {
      lack: isMissing(error)
        ? `it wrote no ${rel}`
        : `${rel} could not be read: ${messageOf(error)}`,
    }
  }
}

function sliceHolding(
  diff: DiffResult,
  symbol: string,
): { slice: SliceRecord; changes: SymbolChange[] } | null {
  const slice = diff.slices?.find((candidate) =>
    candidate.members.some((member) => member === symbol),
  )
  if (slice === undefined) return null
  const members = new Set<string>(slice.members)
  return {
    slice,
    changes: diff.symbols.filter((change) => idsOf(change).some((id) => members.has(id))),
  }
}

function idsOf(change: SymbolChange): string[] {
  return "symbol" in change ? [change.symbol.id] : [change.before.id, change.after.id]
}

function said(runs: readonly AburiRun[]): CallToolResult["content"] {
  return runs
    .filter((run) => run.stderr.length > 0)
    .map((run) => ({
      type: "text" as const,
      text: `aburi ${run.argv[0]} wrote on stderr (exit ${run.exitCode}):\n${run.stderr}`,
    }))
}

function refusesMaxBytes(run: AburiRun): boolean {
  return run.exitCode === 2 && run.stderr.includes("unknown option '--max-bytes'")
}

function described(runs: readonly AburiRun[]) {
  return runs.map((run) => ({
    bin: run.bin,
    argv: [...run.argv],
    exitCode: run.exitCode,
    stderr: run.stderr,
  }))
}

/**
 * What `aburi scan` printed less the `→ <path>` line of each file it wrote, which name the server's
 * own directory: filtered rather than run with `--quiet`, which a workspace CLI before 0.8 lacks.
 */
function censusOf(stdout: string): string {
  return stdout
    .split(/(?<=\n)/)
    .filter((line) => !line.startsWith("→ "))
    .join("")
}

function answered(
  answer: string,
  runs: readonly AburiRun[],
  rest: Record<string, unknown>,
): CallToolResult {
  return {
    content: [{ type: "text", text: answer }, ...said(runs)],
    structuredContent: { answer, runs: described(runs), ...rest },
  }
}

interface Failure {
  /** The runs this call made; the failed one alone by default. */
  readonly runs?: readonly AburiRun[]
  readonly scan?: string
}

/** `lack` says what a run whose code says it answered did not write. */
function unanswered(
  failed: AburiRun,
  { runs = [failed], scan, lack }: Failure & { readonly lack?: string | undefined } = {},
): CallToolResult {
  const ended = failed.exitCode === null ? "ended on a signal" : `exited ${failed.exitCode}`
  const why = lack === undefined ? "" : `: ${lack}`
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: `aburi ${failed.argv[0]} ${ended} without an answer${why}.\n${failed.stderr}`,
      },
    ],
    structuredContent: {
      answer: "",
      runs: described(runs),
      ...(scan === undefined ? {} : { scan }),
    },
  }
}

function refused(reason: string, { runs = [], scan }: Failure = {}): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: reason }],
    structuredContent: {
      answer: "",
      runs: described(runs),
      ...(scan === undefined ? {} : { scan }),
    },
  }
}
