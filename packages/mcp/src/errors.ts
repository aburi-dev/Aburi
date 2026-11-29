export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.trim() : String(error)
}

/** ENOTDIR too: a file standing where the path needs a directory, which Windows reports as ENOENT. */
export function isMissing(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  )
}
