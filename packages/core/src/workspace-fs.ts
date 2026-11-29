import { readFile, stat } from "node:fs/promises"
import { stripUtf8Bom } from "./codepoints"
import { CoreError } from "./errors"
import { describeThrown, isVanishedFile } from "./scan/faults"

export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch (err: unknown) {
    if (isVanishedFile(err)) return false
    throw err
  }
}

/**
 * A workspace manifest's text, or `null` when there is none. One that is there and cannot be read
 * is an identity this run cannot see, so it is refused rather than read as absent.
 */
export async function readManifestText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8")
  } catch (cause) {
    if (isVanishedFile(cause)) return null
    throw new CoreError(
      `Manifest at ${path} could not be read: ${describeThrown(cause)}`,
      { code: "workspace-manifest-unreadable", value: path },
      { cause },
    )
  }
}

export async function readJson(path: string): Promise<unknown> {
  return parseManifestJson(await readFile(path, "utf8"), path)
}

export function parseManifestJson(text: string, path: string): unknown {
  const body = stripUtf8Bom(text)
  try {
    return JSON.parse(body)
  } catch (cause) {
    throw new CoreError(
      `Failed to parse JSON at ${path}: ${describeJsonFailure(body, cause)}`,
      { code: "workspace-manifest-malformed", value: path },
      { cause },
    )
  }
}

// An editor hides a second mark, and the parser's message quotes it as the invisible character.
function describeJsonFailure(body: string, cause: unknown): string {
  if (stripUtf8Bom(body) !== body) {
    return "it opens with more than one byte order mark (U+FEFF), and only one is read past"
  }
  return describeThrown(cause)
}
