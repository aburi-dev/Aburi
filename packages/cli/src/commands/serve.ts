import type { LogLevel } from "../env"
import type { ExitCode } from "../exit-codes"
import { canonicalPath } from "../fs-probe"
import { defaultGitRunner } from "../git/runner"
import { createLogger, type LogWrite } from "../logger"
import { requireWorkerCount } from "../parser-concurrency"
import { createWorkspaceScanner } from "../serve/scanner"
import { serveLanguageServer } from "../serve/server"
import { watchedWorkspace } from "../serve/watched"
import type { WarnFn } from "../warn"
import { resolveWorkspaceRoot } from "../workspace-root"

export interface ServeOptions {
  cwd?: string
  /** Where the client's messages arrive. */
  input: NodeJS.ReadableStream
  /** Where the server's messages go, and nothing else. */
  output: NodeJS.WritableStream
  /** The revision the working tree is compared with; HEAD when left out. */
  base?: string
  configPath?: string
  concurrency?: number
  /** `false` keeps no extraction cache. */
  cache?: boolean
  /** Turns LSP enrichment on or off in every scan, over what the config says. */
  lsp?: boolean
  logLevel?: LogLevel
  log: LogWrite
  warn: WarnFn
  version: string
}

/** A language server over `input` and `output` until the client ends the session. */
export async function runServe(options: ServeOptions): Promise<ExitCode> {
  requireWorkerCount(options.concurrency)
  const cwd = options.cwd ?? process.cwd()
  const root = await canonicalPath(await resolveWorkspaceRoot(cwd))
  const watched = await watchedWorkspace({
    cwd,
    root,
    git: defaultGitRunner,
    shape: options.configPath === undefined ? {} : { configPath: options.configPath },
  })
  const scanner = await createWorkspaceScanner({
    cwd,
    base: options.base ?? "HEAD",
    cache: options.cache ?? true,
    log: options.log,
    warn: options.warn,
    ...(options.configPath === undefined ? {} : { configPath: options.configPath }),
    ...(options.concurrency === undefined ? {} : { concurrency: options.concurrency }),
    ...(options.logLevel === undefined ? {} : { logLevel: options.logLevel }),
    ...(options.lsp === undefined ? {} : { lsp: options.lsp }),
  })
  return serveLanguageServer({
    root,
    input: options.input,
    output: options.output,
    scanner,
    watched,
    version: options.version,
    logger: createLogger({
      ...(options.logLevel === undefined ? {} : { minimum: options.logLevel }),
      write: options.log,
    }),
  })
}
