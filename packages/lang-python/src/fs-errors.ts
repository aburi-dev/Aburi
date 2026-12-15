/** A file system error that says the entry is not there, rather than that it could not be read. */
export function isMissing(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | null)?.code
  return code === "ENOENT" || code === "ENOTDIR"
}

export function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
