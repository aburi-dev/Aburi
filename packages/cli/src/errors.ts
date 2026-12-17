export type CliErrorCode = "input-error" | "config-error" | "runtime-error" | "plugin-error"

export class CliError extends Error {
  readonly code: CliErrorCode
  constructor(message: string, code: CliErrorCode, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "CliError"
    this.code = code
  }
}

/**
 * A scan's config or plugins failed to load, before it read a file: what it failed on is the
 * config and the installed plugins, never the files of the tree it scans.
 */
export class ScanSetupError extends CliError {
  constructor(message: string, code: CliErrorCode, options?: { cause?: unknown }) {
    super(message, code, options)
    this.name = "ScanSetupError"
  }

  /** `error` as a failure of the setup, with its message, code, cause and stack. */
  static from(error: CliError): ScanSetupError {
    const setup = new ScanSetupError(error.message, error.code, { cause: error.cause })
    if (error.stack !== undefined) setup.stack = error.stack
    return setup
  }
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

/** `text` without its closing full stop, to go before more of a sentence. */
export function withoutFullStop(text: string): string {
  return text.endsWith(".") ? text.slice(0, -1) : text
}

export function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const code = (error as { code?: unknown }).code
  return typeof code === "string" ? code : null
}

export function internalFault(phase: string, detail: string, cause: unknown): CliError {
  return new CliError(
    `Internal error${phase}: ${detail}\n` +
      "This is a bug in Aburi, not in your configuration — please report it at " +
      "https://github.com/aburi-dev/Aburi/issues.",
    "runtime-error",
    { cause },
  )
}

export function unplacedErrorCode(
  phase: string,
  kind: string,
  error: { message: string },
  code: never,
): CliError {
  return internalFault(
    phase,
    `${error.message} (${kind} error code ${JSON.stringify(code)} has no exit code)`,
    error,
  )
}

export function assertNever(value: never, subject: string): never {
  throw new CliError(`Unhandled ${subject}: ${JSON.stringify(value)}`, "runtime-error")
}
