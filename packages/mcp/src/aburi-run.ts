import { type ChildProcessByStdio, spawn } from "node:child_process"
import {
  accessSync,
  constants,
  lstatSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  statSync,
} from "node:fs"
import { createRequire, findPackageJSON } from "node:module"
import { dirname, join, resolve, sep } from "node:path"
import type { Readable } from "node:stream"
import { pathToFileURL } from "node:url"
import { codeOf, isMissing, messageOf } from "./errors"

export interface AburiRun {
  /** The CLI's bin the run started: the workspace's own, or the one this package was installed with. */
  readonly bin: string
  /** The arguments the CLI was given, the server's own output directories included. */
  readonly argv: readonly string[]
  /** `null` when the run ended on a signal rather than with a code. */
  readonly exitCode: number | null
  readonly stdout: string
  readonly stderr: string
}

export interface AburiRunOptions {
  readonly cwd: string
  readonly env: NodeJS.ProcessEnv
  readonly signal?: AbortSignal
}

const KILL_AFTER_MS = 5_000

/**
 * Runs the `aburi` CLI in a process of its own. A run settles only once its process has exited,
 * so the next run never meets a cancelled one still cleaning up.
 */
export function runAburi(argv: readonly string[], options: AburiRunOptions): Promise<AburiRun> {
  return new Promise((done, fail) => {
    const { signal } = options
    if (signal?.aborted === true) {
      fail(signal.reason)
      return
    }
    const bin = aburiBin(options.cwd)
    let child: ChildProcessByStdio<null, Readable, Readable>
    try {
      child = spawn(process.execPath, [bin, ...argv], {
        cwd: options.cwd,
        // Its stderr is kept as text, where colour would be escape sequences.
        env: { ...options.env, FORCE_COLOR: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      })
    } catch (error) {
      // Node emits a few start failures and throws the rest, ENOTDIR for a cwd that is a file.
      fail(startFailure(error, options.cwd))
      return
    }
    let escalation: NodeJS.Timeout | undefined
    const stop = () => {
      // On Windows this ends the process at once, with no cleanup of its own.
      child.kill("SIGTERM")
      // A plugin can hold SIGTERM, and the call it served has already ended.
      escalation = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS)
    }
    signal?.addEventListener("abort", stop, { once: true })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk))
    child.on("error", (error) => fail(startFailure(error, options.cwd)))
    child.on("close", (code) => {
      signal?.removeEventListener("abort", stop)
      clearTimeout(escalation)
      done({
        bin,
        argv,
        exitCode: code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      })
    })
  })
}

// Node names the executable, not the directory it could not start the run in.
function startFailure(error: unknown, cwd: string): unknown {
  const fault = directoryFault(cwd)
  return fault === null
    ? error
    : new Error(`aburi cannot start in ${cwd}: it ${fault}.`, { cause: error })
}

/** What keeps a run from starting in `path`, said of it; `null` when nothing does. */
export function directoryFault(path: string): string | null {
  try {
    if (!statSync(path).isDirectory()) return "is not a directory"
    // A directory the process may not enter stats as one all the same.
    accessSync(path, constants.R_OK | constants.X_OK)
    return null
  } catch (error) {
    return faultOf(error)
  }
}

function faultOf(error: unknown): string {
  return isMissing(error) ? "does not exist" : `cannot be read: ${messageOf(error)}`
}

/**
 * The workspace's own CLI when `cwd` resolves one, so a run answers as the CLI the workspace pinned
 * would; else the CLI this package was installed with.
 */
function aburiBin(cwd: string): string {
  const workspace = workspaceManifest(cwd)
  const manifestPath = workspace ?? createRequire(import.meta.url).resolve(MANIFEST)
  const fault = (said: string, cause: unknown): Error =>
    workspace === null ? new Error(`${said}.`, { cause }) : workspaceCliError(said, cause)
  let text: string
  try {
    text = readFileSync(manifestPath, "utf8")
  } catch (error) {
    throw fault(`${manifestPath} ${faultOf(error)}`, error)
  }
  let manifest: { bin?: { aburi?: unknown } }
  try {
    manifest = JSON.parse(text) as typeof manifest
  } catch (error) {
    throw fault(`${manifestPath} does not parse: ${messageOf(error)}`, error)
  }
  const bin = manifest.bin?.aburi
  if (typeof bin !== "string") {
    throw fault(`${manifestPath} declares no "aburi" command in its "bin" field`, undefined)
  }
  return resolve(dirname(manifestPath), bin)
}

const PACKAGE = "@aburi/cli"
const MANIFEST = `${PACKAGE}/package.json`

function workspaceCliError(said: string, cause: unknown): Error {
  return new Error(`The workspace's ${PACKAGE} cannot be run: ${said}.`, { cause })
}

/** The `package.json` of the `@aburi/cli` that `cwd` resolves; `null` when it resolves none. */
function workspaceManifest(cwd: string): string | null {
  const directory = resolve(cwd)
  const pnp = pnpApiFor(directory)
  if (pnp !== null) return pnpResolved(pnp, directory)
  let found: string | undefined
  try {
    found = findPackageJSON(PACKAGE, pathToFileURL(`${directory}${sep}`))
  } catch (error) {
    if (codeOf(error) !== "ERR_MODULE_NOT_FOUND") throw workspaceCliError(messageOf(error), error)
  }
  if (found === undefined) {
    brokenInstallAbove(directory)
    return null
  }
  try {
    // Names the store directory behind pnpm's link, as a run's bin always has.
    return realpathSync.native(found)
  } catch (error) {
    throw workspaceCliError(`${found} ${faultOf(error)}`, error)
  }
}

/**
 * Throws for the first `node_modules/@aburi/cli` above `directory` that is there but is no directory
 * a run could start from: Node's resolver passes over it as if it were absent.
 */
function brokenInstallAbove(directory: string): void {
  for (let at = directory; ; at = dirname(at)) {
    const entry = join(at, "node_modules", PACKAGE)
    let link: boolean
    try {
      link = lstatSync(entry).isSymbolicLink()
    } catch (error) {
      if (!isMissing(error)) throw workspaceCliError(`${entry} ${faultOf(error)}`, error)
      if (dirname(at) === at) return
      continue
    }
    const fault = directoryFault(entry)
    if (fault === null) return
    const said = link
      ? `${entry} links to ${readlinkSync(entry)}, which ${fault}`
      : `${entry} ${fault}`
    throw workspaceCliError(said, undefined)
  }
}

/** The parts of Yarn PnP's runtime API a run reads. */
interface PnpApi {
  resolveToUnqualified(request: string, issuer: string): string | null
}

/** Yarn PnP's API for the project holding `directory`; `null` outside PnP or any PnP project. */
function pnpApiFor(directory: string): PnpApi | null {
  // PnP's runtime adds `findPnpApi` to the builtin, which `import` would not see.
  const { findPnpApi } = process.getBuiltinModule("node:module") as typeof import("node:module") & {
    findPnpApi?: (lookupSource: string) => PnpApi | null
  }
  return findPnpApi?.(directory) ?? null
}

// A PnP project has no node_modules for `findPackageJSON` to walk; its runtime resolves from its
// own map, which it rereads once an install rewrites it.
function pnpResolved(pnp: PnpApi, directory: string): string | null {
  let packageDirectory: string | null
  try {
    // The package's directory, not a file in it: like `findPackageJSON`, it applies no `exports`.
    packageDirectory = pnp.resolveToUnqualified(PACKAGE, `${directory}${sep}`)
  } catch (error) {
    // A workspace CLI that is there but does not load must not be answered for by another CLI.
    if (codeOf(error) === "MODULE_NOT_FOUND") return null
    throw workspaceCliError(messageOf(error), error)
  }
  return packageDirectory === null ? null : join(packageDirectory, "package.json")
}
