import { readFile } from "node:fs/promises"
import { errorCode } from "./errors"

/** The `package.json` at `path`, or null where there is none to read as a JSON object. */
export async function readManifest(
  path: string,
): Promise<Readonly<Record<string, unknown>> | null> {
  let text: string
  try {
    text = await readFile(path, "utf8")
  } catch (error) {
    // Node's search for a package scope passes over each of these.
    const code = errorCode(error)
    if (code === "ENOENT" || code === "ENOTDIR" || code === "EISDIR") return null
    throw error
  }
  try {
    const manifest: unknown = JSON.parse(text)
    return typeof manifest === "object" && manifest !== null && !Array.isArray(manifest)
      ? (manifest as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}
