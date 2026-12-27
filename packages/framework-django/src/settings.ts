import {
  declaredBy,
  dottedName,
  type Given,
  givenIn,
  type Node,
  type PythonFile,
  wholeText,
} from "@aburi/python-support"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtKind, RouteDeclaration, SymbolClassification } from "@aburi/types"
import { DJANGO_PREFIX } from "./ext-kinds"

const REST_GUARDS: readonly string[] = [
  "DEFAULT_AUTHENTICATION_CLASSES",
  "DEFAULT_PERMISSION_CLASSES",
  "DEFAULT_THROTTLE_CLASSES",
]

/** Reads the settings that say what a project serves and what it runs ahead of every view. */
export function settingSymbol(name: string, file: PythonFile): SymbolClassification | null {
  switch (name) {
    case "ROOT_URLCONF": {
      const modules = valuesGiven(name, file).flatMap((value) => wholeText(value, file) ?? [])
      if (modules.length === 0) return null
      return {
        ...classified("root-urlconf", name),
        routes: [
          { kind: "scope", protocol: "http", root: true },
          ...[...new Set(modules)].map(
            (module): RouteDeclaration => ({
              kind: "mount",
              protocol: "http",
              path: "/",
              module,
              name: "urlpatterns",
            }),
          ),
        ],
      }
    }
    case "MIDDLEWARE":
      return middleware(name, namesHeld(name, file))
    case "REST_FRAMEWORK":
      return middleware(
        name,
        REST_GUARDS.flatMap((setting) =>
          valuesGiven(name, file).flatMap((value) => {
            const listed = entryOf(value, setting, file)
            return listed === null ? [] : namesIn(listed, file, [])
          }),
        ),
      )
    default:
      return null
  }
}

function valuesGiven(name: string, file: PythonFile): Node[] {
  return (givenIn(file).get(name) ?? []).map(({ value }) => value)
}

function middleware(setting: string, names: readonly string[]): SymbolClassification | null {
  if (names.length === 0) return null
  return { ...classified("middleware", setting), middleware: [...new Set(names)] }
}

function classified(
  role: string,
  setting: string,
): Pick<SymbolClassification, "extKind" | "derivedBy" | "confidence"> {
  const extKind = `${DJANGO_PREFIX}:${role}` as ExtKind
  return { extKind, derivedBy: `${extKind}:${setting}`, confidence: "high" }
}

const LISTS_FOLLOWED = 8

/**
 * The dotted names a list holds after all the module gives it, in the order Django runs them, those
 * of the settings it imports the list from ahead where it adds to them. A list a condition chooses
 * holds what each branch gives it, as either may run.
 */
function namesHeld(name: string, file: PythonFile, among: readonly string[] = []): string[] {
  if (among.length > LISTS_FOLLOWED || among.includes(name)) return []
  const within = [...among, name]
  const imported = (): string[] => {
    const held = declaredBy(name, file, (each) => (each === file ? NOTHING_GIVEN : givenIn(each)))
    return held === null ? [] : namesGiven(held.value, held.file, () => [], within)
  }
  const own = givenIn(file).get(name)
  return own === undefined ? imported() : namesGiven(own, file, imported, within)
}

function namesGiven(
  held: readonly Given[],
  file: PythonFile,
  before: () => readonly string[],
  among: readonly string[],
): string[] {
  let names: readonly string[] | null = null
  for (const { value, adds } of held) {
    const given = namesIn(value, file, among)
    // `MIDDLEWARE = ["first", *MIDDLEWARE]` puts what it held where it names itself.
    const itself = given.indexOf(ITSELF)
    if (itself >= 0) names = given.toSpliced(itself, 1, ...(names ?? before()))
    else if (adds === "first") names = [...given, ...(names ?? before())]
    else names = [...(names ?? (adds === null ? [] : before())), ...given]
  }
  return (names ?? []).filter((name) => name !== ITSELF)
}

const NOTHING_GIVEN: ReadonlyMap<string, readonly Given[]> = new Map()
const ITSELF = ""

/** The dotted names a value spells: a list's, those of what is added to it, and of the lists it names. */
function namesIn(listed: Node, file: PythonFile, among: readonly string[]): string[] {
  const names: string[] = []
  const unread = new Unread([listed])
  for (const written of unread) {
    const node = throughParentheses(written)
    if (LISTS.has(node.type)) unread.add(writtenChildren(node))
    else {
      const name = dottedName(node)
      const text = wholeText(node, file)
      if (text !== null) names.push(text)
      else if (name !== null) {
        names.push(...(name === among.at(-1) ? [ITSELF] : namesHeld(name, file, among)))
      }
    }
  }
  return names
}

const LISTS: ReadonlySet<string> = new Set(["list", "list_splat", "tuple", "binary_operator"])

function entryOf(value: Node, key: string, file: PythonFile): Node | null {
  if (value.type !== "dictionary") return null
  for (const pair of writtenChildren(value)) {
    const named = pair.childForFieldName("key")
    if (named !== null && wholeText(named, file) === key) return pair.childForFieldName("value")
  }
  return null
}
