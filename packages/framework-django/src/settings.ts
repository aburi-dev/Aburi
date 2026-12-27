import { type Node, type PythonFile, wholeText } from "@aburi/python-support"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtKind, SymbolClassification } from "@aburi/types"
import { DJANGO_PREFIX } from "./ext-kinds"

const REST_GUARDS: readonly string[] = [
  "DEFAULT_AUTHENTICATION_CLASSES",
  "DEFAULT_PERMISSION_CLASSES",
  "DEFAULT_THROTTLE_CLASSES",
]

/** Reads the settings that say what a project serves and what it runs ahead of every view. */
export function settingSymbol(name: string, file: PythonFile): SymbolClassification | null {
  const value = file.assigned.get(name)
  if (value === undefined) return null
  switch (name) {
    case "ROOT_URLCONF": {
      const module = wholeText(value, file)
      if (module === null) return null
      return {
        ...classified("root-urlconf", name),
        routes: [
          { kind: "scope", protocol: "http", root: true },
          { kind: "mount", protocol: "http", path: "/", module, name: "urlpatterns" },
        ],
      }
    }
    case "MIDDLEWARE":
      return middleware(name, namesIn(value, file))
    case "REST_FRAMEWORK":
      return middleware(
        name,
        REST_GUARDS.flatMap((setting) => {
          const listed = entryOf(value, setting, file)
          return listed === null ? [] : namesIn(listed, file)
        }),
      )
    default:
      return null
  }
}

function middleware(setting: string, names: readonly string[]): SymbolClassification | null {
  return names.length === 0 ? null : { ...classified("middleware", setting), middleware: names }
}

function classified(
  role: string,
  setting: string,
): Pick<SymbolClassification, "extKind" | "derivedBy" | "confidence"> {
  const extKind = `${DJANGO_PREFIX}:${role}` as ExtKind
  return { extKind, derivedBy: `${extKind}:${setting}`, confidence: "high" }
}

/** The dotted names a list spells, one added to it by `+` with them. */
function namesIn(listed: Node, file: PythonFile): string[] {
  const names: string[] = []
  const unread = new Unread([listed])
  for (const written of unread) {
    const node = throughParentheses(written)
    if (LISTS.has(node.type)) unread.add(writtenChildren(node))
    else {
      const name = wholeText(node, file)
      if (name !== null) names.push(name)
    }
  }
  return names
}

const LISTS: ReadonlySet<string> = new Set(["list", "tuple", "binary_operator"])

function entryOf(value: Node, key: string, file: PythonFile): Node | null {
  if (value.type !== "dictionary") return null
  for (const pair of writtenChildren(value)) {
    const named = pair.childForFieldName("key")
    if (named !== null && wholeText(named, file) === key) return pair.childForFieldName("value")
  }
  return null
}
