import { importedName, type PythonFile } from "@aburi/python-support"

/** The packages whose classes and functions the plugin knows. */
export const PACKAGES: ReadonlySet<string> = new Set(["django", "rest_framework"])

/** The name Django or REST framework exports what `written` names under; null for any other. */
export function exportedName(written: string, file: PythonFile): string | null {
  // `class LoginView(LoginView)` takes the name of the one it extends.
  const isOwn = file.classes.get(written) !== undefined || file.functions.get(written) !== undefined
  if (isOwn) return null
  // What a module beside the file imports goes unread, so a name there is what it is called.
  if (file.isCompanion) return lastSegment(written)
  const imported = importedName(file.imports, written)
  const [from = ""] = imported?.split(".") ?? []
  return imported !== null && PACKAGES.has(from) ? lastSegment(imported) : null
}

/** The name itself, past the module or the object it is read off. */
export function lastSegment(name: string): string {
  return name.slice(name.lastIndexOf(".") + 1)
}
