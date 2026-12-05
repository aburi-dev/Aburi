export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message.trim() : String(error)
}

export function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined
}

/** ENOTDIR too: a file standing where the path needs a directory, which Windows reports as ENOENT. */
export function isMissing(error: unknown): boolean {
  const code = codeOf(error)
  return code === "ENOENT" || code === "ENOTDIR"
}
