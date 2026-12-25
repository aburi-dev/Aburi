import { createRequire } from "node:module"
import { parentPort, Worker, workerData } from "node:worker_threads"
import type { LspServerProcess, ScanProgress } from "@aburi/core"
import type { LogLevel } from "../env"
import { CliError, errorMessage, internalFault } from "../errors"
import type { LogWrite } from "../logger"
import { describedForThread, rebuiltFromThread, type ThreadThrown } from "../thread-errors"
import type { WarnFn } from "../warn"
import { WORKER_RESOURCE_LIMITS } from "../worker-limits"
import { runScan, type ScanOptions } from "./scan"
import type { ScanReport } from "./scan-report"

type DataOnly<T> = {
  [K in keyof T]: NonNullable<T[K]> extends (...args: never[]) => unknown ? never : T[K]
}

/**
 * Options either side of a diff scans with. The base's are cloned into a thread, so none may be a
 * function; `log`, `progress` and `incidents` stay with the caller, which decides where a scan's
 * lines go and when its incidents are said.
 */
export type PortableScanOptions = DataOnly<
  Omit<ScanOptions, "log" | "progress" | "signal" | "onLspServerProcess" | "incidents">
>

export interface ThreadedScan {
  /** How a warning from the thread after the scan ended names the scan, as `base ref "main"`. */
  name: string
  log: LogWrite
  progress?: (progress: ScanProgress) => void
  warn: WarnFn
  /**
   * Ends the thread, once a language server it runs is shut down, and the scan rejects with the
   * signal's reason once the thread has stopped.
   */
  signal?: AbortSignal
  /** How to run the scan on the main thread instead, told with a failure of the thread; null where none can. */
  mainThreadHint: string | null
}

interface ThreadData {
  options: PortableScanOptions
  /** Whether the caller shows progress, so that a thread nobody watches posts none. */
  progress: boolean
}

type FromThread =
  | { kind: "log"; line: string; level: LogLevel }
  | { kind: "progress"; progress: ScanProgress }
  | { kind: "server"; process: LspServerProcess }
  | { kind: "done"; report: ScanReport }
  | { kind: "failed"; thrown: ThreadThrown }

/** Asks the thread to stop its scan, which shuts its language server down. */
const ABORT = "abort"

// Longer than a scan spends on shutting down a server that heeds nothing, its kill included.
const STOP_WITHIN_MS = 4000

const PHASE = " while scanning in a worker thread"

/** How `aburi diff` scans its base on the main thread. */
export const SCAN_ON_THE_MAIN_THREAD =
  "Run with --no-parallel-scans (parallelScans: false) to scan it on the main thread."

/**
 * `runScan` on a thread of its own; its log lines and progress reach `scan` in the order sent. Its
 * errors leave the scan unnamed: the caller prefixes the side and its commit.
 */
export function scanInThread(
  options: PortableScanOptions,
  scan: ThreadedScan,
): Promise<ScanReport> {
  const hinted = (text: string, separator: string): string =>
    scan.mainThreadHint === null ? text : `${text}${separator}${scan.mainThreadHint}`
  return new Promise((resolve, reject) => {
    const { signal } = scan
    if (signal?.aborted === true) {
      reject(signal.reason)
      return
    }
    const data: ThreadData = { options, progress: scan.progress !== undefined }
    // Limited as a parser worker is, so the base nests no deeper than a scan on the main thread
    // and holds no more young generation than its head's workers.
    const worker = new Worker(scanWorkerPath(hinted), {
      workerData: data,
      resourceLimits: WORKER_RESOURCE_LIMITS,
    })
    // The language servers the thread has started and not said the end of.
    const servers = new Set<number>()
    let settled = false
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener("abort", aborted)
      finish()
      // A plugin may leave a handle open, which would keep the thread, and so the process, alive.
      void worker.terminate()
    }
    const aborted = (): void => {
      settled = true
      const reason: unknown = signal?.reason
      const stopped = servers.size === 0 ? Promise.resolve() : scanStopped(worker)
      // Rejected once the thread has stopped, so a caller that cleans up after it finds nothing still writing.
      stopped
        .then(() => worker.terminate())
        .then(
          () => reject(reason),
          () => reject(reason),
        )
    }
    signal?.addEventListener("abort", aborted, { once: true })
    worker.on("message", (message: FromThread) => {
      switch (message.kind) {
        case "log":
          scan.log(message.line, message.level)
          break
        case "progress":
          scan.progress?.(message.progress)
          break
        case "server":
          if (message.process.running) servers.add(message.process.pid)
          else servers.delete(message.process.pid)
          break
        case "done":
          settle(() => resolve(message.report))
          break
        case "failed":
          settle(() => reject(rebuiltFromThread(message.thrown)))
          break
        default:
          settle(() =>
            reject(
              internalFault(
                PHASE,
                `the thread sent ${JSON.stringify(message satisfies never)}, a message of no known kind`,
                null,
              ),
            ),
          )
      }
    })
    worker.on("error", (error: unknown) => {
      if (settled) {
        scan.warn(
          `⚠ The scan of ${scan.name} threw on its worker thread after it ended: ${errorMessage(error)}`,
        )
        return
      }
      settle(() =>
        reject(
          new CliError(
            hinted(
              `The scan threw outside its own error handling, on its worker thread: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`,
              "\n",
            ),
            "runtime-error",
            { cause: error },
          ),
        ),
      )
    })
    worker.on("exit", (code) => {
      for (const pid of servers) kill(pid)
      if (settled) return
      settled = true
      signal?.removeEventListener("abort", aborted)
      reject(
        new CliError(
          hinted(
            `The scan ended its worker thread with exit code ${code} before it finished; a plugin may have called process.exit().`,
            " ",
          ),
          "runtime-error",
        ),
      )
    })
  })
}

/** Has the thread stop its scan, and waits until it has, or until it has taken too long to. */
async function scanStopped(worker: Worker): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await new Promise<void>((resolve) => {
    timer = setTimeout(resolve, STOP_WITHIN_MS)
    worker.on("exit", () => resolve())
    worker.on("message", ({ kind }: FromThread) => {
      if (kind === "done" || kind === "failed") resolve()
    })
    worker.postMessage(ABORT)
  })
  clearTimeout(timer)
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL")
  } catch {
    // It ended as its thread did, which then could not say so.
  }
}

/** The worker thread's side of `scanInThread`. */
export function serveScan(): void {
  const port = parentPort
  if (port === null) throw internalFault(PHASE, "serveScan ran outside a worker thread", null)
  const { options, progress } = workerData as ThreadData
  const send = (message: FromThread): void => port.postMessage(message)
  const stop = new AbortController()
  port.once("message", () => stop.abort())
  // Listening alone must not keep a thread whose scan is over, or stuck, from ending.
  port.unref()
  runScan({
    ...options,
    signal: stop.signal,
    onLspServerProcess: (process) => send({ kind: "server", process }),
    log: (line, level) => send({ kind: "log", line, level }),
    ...(progress ? { progress: (sent) => send({ kind: "progress", progress: sent }) } : {}),
  })
    .then((report) => send({ kind: "done", report }))
    .catch((error: unknown) => send({ kind: "failed", thrown: describedForThread(error) }))
}

function scanWorkerPath(hinted: (text: string, separator: string) => string): string {
  try {
    return createRequire(import.meta.url).resolve("#scan-worker")
  } catch (error) {
    // A bundle that inlines @aburi/cli leaves its worker script behind.
    throw new CliError(
      hinted(
        `The worker script that scans on a thread of its own cannot be found from ${import.meta.url}.`,
        " ",
      ),
      "runtime-error",
      { cause: error },
    )
  }
}
