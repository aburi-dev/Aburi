import { existsSync, readdirSync, realpathSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { toDocumentPath } from "@aburi/core"

/** `path` relative to `directory`, in native separators; null when it is not below it. */
function below(directory: string, path: string): string | null {
  const within = relative(directory, path)
  if (within === "" || within === ".." || within.startsWith(`..${sep}`) || isAbsolute(within)) {
    return null
  }
  return within
}

function realpathOf(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}

// The IR composes the accents of a name, which the disk and the client may hold decomposed.
const MAY_BE_SPELLED_OTHERWISE = /\P{ASCII}/u

/** `file`, an IR path, as the disk spells it under `root`, in native separators. */
function spelledOnDisk(root: string, file: string): string {
  return file.split("/").reduce((directory, segment) => {
    if (!MAY_BE_SPELLED_OTHERWISE.test(segment)) return join(directory, segment)
    const entries = entriesOf(join(root, directory))
    const entry = entries.includes(segment)
      ? segment
      : entries.find((name) => name.normalize("NFC") === segment)
    return join(directory, entry ?? segment)
  }, "")
}

function entriesOf(directory: string): string[] {
  try {
    return readdirSync(directory)
  } catch {
    return []
  }
}

/**
 * Translates between the client's `file:` URIs and the IR's workspace-relative paths. The root is
 * the physical directory the scan reads; a client that opened the workspace through a symlink keeps
 * its own spelling of it, and of the files below it, so diagnostics land on the documents it has open.
 */
export class WorkspacePaths {
  #spelling: string
  /** By IR path, the name of the document the client last had of a file, in native separators. */
  readonly #named = new Map<string, string>()

  constructor(readonly root: string) {
    this.#spelling = root
  }

  /** Adopts the first folder the client names that reaches the root through a symlink. */
  adoptClientFolders(uris: readonly string[]): void {
    for (const uri of uris) {
      const folder = pathOfUri(uri)
      if (folder === null) continue
      const physical = realpathOf(folder)
      if (physical === null || physical === folder) continue
      const step = relative(physical, this.root)
      if (isAbsolute(step)) continue
      const spelling = resolve(folder, step)
      if (realpathOf(spelling) === this.root) {
        this.#spelling = spelling
        return
      }
    }
  }

  /** The file `uri` names, relative to the root in native separators; null outside it. */
  relativePathOf(uri: string): string | null {
    const path = pathOfUri(uri)
    if (path === null) return null
    const spelled = this.#withinRoot(path)
    if (spelled !== null) return spelled
    const physical = realpathOf(path)
    return physical === null ? null : below(this.root, physical)
  }

  /** The path `uri` names, absolute: below the root, under its physical spelling; null for no file. */
  physicalPathOf(uri: string): string | null {
    const path = pathOfUri(uri)
    if (path === null) return null
    const within = this.#withinRoot(path)
    return within === null ? path : join(this.root, within)
  }

  /** The IR path of the file `uri` names; null for one outside the workspace or no file. */
  fileOf(uri: string): string | null {
    const within = this.relativePathOf(uri)
    if (within === null) return null
    try {
      return toDocumentPath(within.split(sep).join("/"))
    } catch {
      return null
    }
  }

  /** Names the file `uri` names as `uri` does from here on: the client has a document of that URI. */
  adoptDocument(uri: string): void {
    const path = pathOfUri(uri)
    const within = path === null ? null : this.#withinRoot(path)
    if (within !== null && MAY_BE_SPELLED_OTHERWISE.test(within)) {
      this.#named.set(within.split(sep).join("/").normalize("NFC"), within)
    }
  }

  /** The URI of an IR path, under the name of the client's document of it, or else the disk's. */
  uriOf(file: string): string {
    const named = this.#named.get(file)
    const spelled =
      named !== undefined && existsSync(join(this.root, named))
        ? named
        : spelledOnDisk(this.root, file)
    return pathToFileURL(join(this.#spelling, spelled)).href
  }

  #withinRoot(path: string): string | null {
    return below(this.#spelling, path) ?? below(this.root, path)
  }
}

function pathOfUri(uri: string): string | null {
  if (!uri.startsWith("file:")) return null
  try {
    return fileURLToPath(uri)
  } catch {
    return null
  }
}
