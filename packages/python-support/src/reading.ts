import { asSyntaxNode, type ClassifiedFile, oncePerModule, syntaxTreeRoot } from "@aburi/core"
import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { FrameworkClassifyContext, FrameworkFileContext, ImportEdge } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { definitionOf, dottedName } from "./ast"
import { stringPiecesOf } from "./strings"

/** What a framework plugin is handed as an opaque node, read as the parser's; null for any other value. */
export function asPythonNode(value: unknown): Node | null {
  return asSyntaxNode(value) === null ? null : (value as Node)
}

export interface CallArguments {
  readonly positional: readonly Node[]
  readonly keywords: ReadonlyMap<string, Node>
}

export const NO_ARGUMENTS: CallArguments = { positional: [], keywords: new Map() }

/** A call's arguments, those a `*` or a `**` unpacks left out with the positions after them. */
export function argumentsOf(call: Node): CallArguments {
  const positional: Node[] = []
  const keywords = new Map<string, Node>()
  let placed = true
  const written = call.childForFieldName("arguments")
  // A lone generator is handed without the parentheses of a list.
  const listed = written?.type === "argument_list" ? writtenChildren(written) : []
  for (const argument of listed) {
    if (argument.type === "keyword_argument") {
      const name = argument.childForFieldName("name")
      const value = argument.childForFieldName("value")
      if (name !== null && value !== null) keywords.set(name.text, throughParentheses(value))
    } else if (argument.type === "list_splat") placed = false
    else if (placed && argument.type !== "dictionary_splat") {
      positional.push(throughParentheses(argument))
    }
  }
  return { positional, keywords }
}

/** The argument a parameter takes, by its name or its place; null where it is left out or `None`. */
export function argumentOf(
  { positional, keywords }: CallArguments,
  name: string,
  at?: number,
): Node | null {
  const value = keywords.get(name) ?? (at === undefined ? undefined : positional[at])
  return value === undefined || value.type === "none" ? null : value
}

type Bound = Pick<ReadonlyMap<string, Node>, "get">

/** What of a file a framework plugin asks for each of its Symbols, read once. */
export interface PythonFile {
  readonly path: string
  readonly imports: readonly ImportEdge[]
  /** Whether it is a module the file being classified imports, whose own imports go unread. */
  readonly isCompanion: boolean
  readonly module: Node
  /** The value of each name one assignment binds, at the module's top level or in the block read. */
  readonly assigned: Bound
  /** The functions the module's top level defines, by name. */
  readonly functions: Bound
  /** The classes it defines there, by name. */
  readonly classes: Bound
  /** The names the block that is read binds itself, which hide what the module gives them. */
  readonly hidden: ReadonlySet<string>
  /** The file as its module reads it, for one a block reads. */
  readonly outer: PythonFile | null
  /** The module an import names, where `companionFilesOf` named its file and the scan holds it. */
  moduleNamed(source: string): PythonFile | null
}

type ReadContext = ClassifiedFile & Partial<Pick<FrameworkClassifyContext, "companions">>

export const pythonFileOf: (ctx: ReadContext, node: Node) => PythonFile = (ctx, node) =>
  readFile(ctx, node)

const readFile = oncePerModule(
  ({ file, imports, companions }: ReadContext, program): PythonFile => {
    const { path } = file
    const modules = new Map<string, PythonFile | null>()
    const read = (source: string): PythonFile | null => {
      for (const named of modulePaths(source, path)) {
        const root = syntaxTreeRoot(companions?.get(named)?.tree)
        // A module's own imports are not among what a companion is handed with.
        if (root !== null) return readModule(named, null, root as unknown as Node, () => null)
      }
      return null
    }
    return readModule(path, imports, program as unknown as Node, (source) => {
      const known = modules.get(source)
      if (known !== undefined) return known
      const found = read(source)
      modules.set(source, found)
      return found
    })
  },
)

function readModule(
  path: string,
  imports: readonly ImportEdge[] | null,
  module: Node,
  moduleNamed: PythonFile["moduleNamed"],
): PythonFile {
  return {
    path,
    imports: imports ?? [],
    isCompanion: imports === null,
    module,
    assigned: assignedIn(module),
    functions: definedIn(module, "function_definition"),
    classes: definedIn(module, "class_definition"),
    hidden: NOTHING_HIDDEN,
    outer: null,
    moduleNamed,
  }
}

const NOTHING_HIDDEN: ReadonlySet<string> = new Set()

/** `file` as a block reads it that binds the names of `hidden`, `own` being the values it says of them. */
export function withinBlock(file: PythonFile, hidden: ReadonlySet<string>, own: Bound): PythonFile {
  const unhidden = (bound: Bound): Bound => ({
    get: (name) => (hidden.has(headOf(name)) ? undefined : bound.get(name)),
  })
  const assigned = unhidden(file.assigned)
  return {
    ...file,
    outer: file,
    hidden,
    assigned: { get: (name) => own.get(name) ?? assigned.get(name) },
    functions: unhidden(file.functions),
    classes: unhidden(file.classes),
  }
}

const headOf = (name: string): string => name.split(".", 1)[0] ?? name

/**
 * Where each module a file imports may be, the module itself being imported or a name `isRead` says a
 * framework looks up in it.
 */
export function companionFilesOf(
  { file, imports }: FrameworkFileContext,
  isRead: (name: string) => boolean = () => true,
): string[] {
  const paths = new Set<string>()
  for (const { source, symbols, reexportsAll } of imports) {
    if (symbols !== "*" && reexportsAll !== true && !symbols.some(isRead)) continue
    for (const path of modulePaths(source, file.path)) paths.add(path)
  }
  return [...paths]
}

/**
 * Where a module a file imports may be: a relative one from the file's directory, an absolute one
 * from the directory its first package is in, where the file is inside it, and from the file's own
 * directory and each above it, any of which may be on the path Python looks modules up along.
 */
function modulePaths(source: string, path: string): string[] {
  const directories = path.split("/").slice(0, -1)
  if (/^\.\.?(?:\/|$)/.test(source)) return moduleFiles(directories, source.split("/"))
  const names = source.split(".")
  const inside = directories.lastIndexOf(names[0] ?? "")
  const from = directories.map((_, above) => directories.slice(0, directories.length - above))
  return [...(inside < 0 ? [] : [directories.slice(0, inside)]), ...from, []].flatMap((directory) =>
    moduleFiles(directory, names),
  )
}

function moduleFiles(from: readonly string[], steps: readonly string[]): string[] {
  const at = [...from]
  for (const step of steps) {
    if (step === "..") at.pop()
    else if (step !== ".") at.push(step)
  }
  const module = at.join("/")
  return module === "" ? [] : [`${module}.py`, `${module}/__init__.py`]
}

/** Whether an import names a module that is, by its spelling, of the package the file is in. */
export function isOwnPackage(source: string, path: string): boolean {
  if (source.startsWith(".")) return true
  const [first = ""] = source.split(".")
  return path.split("/").slice(0, -1).includes(first)
}

/** What a name holds, and the file that says so: assigned once in the module, or in one it imports. */
export function heldBy(name: string, file: PythonFile): Declared | null {
  return declaredBy(name, file, ({ assigned }) => assigned)
}

/** The function a name is, of the module or of one it imports. */
export function functionNamed(name: string, file: PythonFile): Declared | null {
  return ofModule(declaredBy(name, file, ({ functions }) => functions))
}

// What a definition names is the module's, whichever block names the definition.
function ofModule(declared: Declared | null): Declared | null {
  const outer = declared?.file.outer ?? null
  return declared === null || outer === null ? declared : { ...declared, file: outer }
}

/**
 * The class a name binds, of the module or of one it imports. `within` is a class whose bases are
 * read: it is no base of its own, so its name there is what the module bound to it before.
 */
export function classNamed(name: string, file: PythonFile, within?: Node): Declared | null {
  return ofModule(
    declaredBy(name, file, ({ classes }) => ({
      get: (written) => {
        const declared = classes.get(written)
        return declared?.id === within?.id ? undefined : declared
      },
    })),
  )
}

/** A value and the file it is written in, whose names it is read with. */
export interface Declared<T = Node> {
  readonly value: T
  readonly file: PythonFile
}

/** What `among` says of a name: of the file's own, or of the module it imports the name from. */
export function declaredBy<T>(
  name: string,
  file: PythonFile,
  among: (file: PythonFile) => { get(name: string): T | undefined },
): Declared<T> | null {
  const own = among(file).get(name)
  if (own !== undefined) return { value: own, file }
  if (file.hidden.has(headOf(name))) return null
  const member = name.lastIndexOf(".")
  for (const { source, symbols, namespaceBinding, reexportsAll } of file.imports) {
    // `deps.CurrentUser`, off a module the file imports whole.
    const isOfModule = member > 0 && namespaceBinding === name.slice(0, member)
    const imported = isOfModule
      ? name.slice(member + 1)
      : reexportsAll === true && member < 0
        ? name
        : importedAs(name, symbols)
    if (imported === null) continue
    const module = file.moduleNamed(source)
    const value = module === null ? undefined : among(module).get(imported)
    if (module !== null && value !== undefined) return { value, file: module }
  }
  return null
}

/** The name a module exports what a file binds to `local` under; null where it imports no such name. */
function importedAs(local: string, symbols: ImportEdge["symbols"]): string | null {
  if (symbols === "*") return null
  for (const symbol of symbols) {
    const [imported = symbol, bound = imported] = symbol.split(" as ")
    if (bound === local) return imported
  }
  return null
}

/** Whether an import of the file binds what a name starts from. */
export function isImported(file: PythonFile, written: string): boolean {
  return edgesBinding(file, written).length > 0
}

/** Whether an import binds what a name starts from to a module of the workspace the file reads. */
export function isOfWorkspace(file: PythonFile, written: string): boolean {
  return edgesBinding(file, written).some(({ source }) => file.moduleNamed(source) !== null)
}

function edgesBinding({ imports, hidden }: PythonFile, written: string): readonly ImportEdge[] {
  const head = headOf(written)
  if (hidden.has(head)) return []
  return imports.filter(
    ({ symbols, namespaceBinding }) =>
      importedAs(head, symbols) !== null ||
      (namespaceBinding !== undefined && headOf(namespaceBinding) === head),
  )
}

/** What a block's own statements define of one kind, by name. */
export function definedIn(
  block: Node,
  type: "function_definition" | "class_definition",
): ReadonlyMap<string, Node> {
  const defined = new Map<string, Node>()
  for (const statement of writtenChildren(block)) {
    const definition = definitionOf(statement)
    const name = definition.childForFieldName("name")
    if (definition.type === type && name !== null) defined.set(name.text, definition)
  }
  return defined
}

/** The value of each name one assignment among a block's own statements binds. */
export function assignedIn(block: Node): ReadonlyMap<string, Node> {
  const assigned = new Map<string, Node>()
  const twice = new Set<string>()
  for (const statement of writtenChildren(block)) {
    const assignment = assignmentOf(statement)
    if (assignment === null) continue
    if (assigned.has(assignment.target)) twice.add(assignment.target)
    assigned.set(assignment.target, assignment.value)
  }
  for (const name of twice) assigned.delete(name)
  return assigned
}

export interface Assignment {
  /** The name or the member it assigns, `app` or `self.app`. */
  readonly target: string
  readonly value: Node
}

/** What a statement assigns to one name or member; null for any other statement. */
export function assignmentOf(statement: Node): Assignment | null {
  if (statement.type !== "expression_statement") return null
  const [assignment, ...more] = writtenChildren(statement)
  if (assignment?.type !== "assignment" || more.length > 0) return null
  const left = assignment.childForFieldName("left")
  const right = assignment.childForFieldName("right")
  const target = left === null ? null : dottedName(left)
  return target === null || right === null ? null : { target, value: throughParentheses(right) }
}

/**
 * The name a module outside the file gives what `written` names in it: `fastapi.Depends` for
 * `Depends`, `D` or `fastapi.Depends`, however the file imports it; null for a name no import binds.
 */
export function importedName(imports: readonly ImportEdge[], written: string): string | null {
  let found: { readonly name: string; readonly length: number } | null = null
  const consider = (local: string, name: string): void => {
    if (written !== local && !written.startsWith(`${local}.`)) return
    if (found !== null && found.length >= local.length) return
    found = { name: `${name}${written.slice(local.length)}`, length: local.length }
  }
  for (const { source, symbols, namespaceBinding, dynamic } of imports) {
    if (dynamic) continue
    if (namespaceBinding !== undefined) consider(namespaceBinding, source)
    if (symbols === "*") continue
    for (const symbol of symbols) {
      const [imported = symbol, local = imported] = symbol.split(" as ")
      consider(local, `${source}.${imported}`)
    }
  }
  return (found as { readonly name: string } | null)?.name ?? null
}

/** Whether an import binds what `written` starts from to something outside the workspace. */
export function isFromPackage(imports: readonly ImportEdge[], written: string): boolean {
  const [head] = written.split(".")
  return imports.some(({ origins, symbols, namespaceBinding }) => {
    if (origins === undefined) return false
    if (symbols === "*") return namespaceBinding?.split(".")[0] === head && origins.has("*")
    return symbols.some((symbol) => {
      const [imported = symbol, local = imported] = symbol.split(" as ")
      return local === head && origins.has(imported)
    })
  })
}

/** Whether the file imports `module` or something below it. */
export function importsModule(imports: readonly ImportEdge[], module: string): boolean {
  return imports.some(({ source }) => source === module || source.startsWith(`${module}.`))
}

/** The dotted name a reference or a call of one spells, `users.router` or the `make` of `make()`. */
export function referredName(node: Node | null): string | null {
  if (node === null) return null
  const written = throughParentheses(node)
  const called = written.type === "call" ? written.childForFieldName("function") : written
  return called === null ? null : dottedName(called)
}

const CONSTANTS_FOLLOWED = 8

/**
 * The text a value holds: string literals, side by side or added, and names the module assigns one
 * once. Each run the source does not say is a `null` piece.
 */
export function textPieces(
  node: Node,
  file: PythonFile,
  follow: number = CONSTANTS_FOLLOWED,
): readonly (string | null)[] {
  const value = throughParentheses(node)
  switch (value.type) {
    case "string": {
      const read = stringPiecesOf(value)
      if (read === null || read.kind.includes("b")) return [null]
      return read.pieces.flatMap((piece) => {
        if (typeof piece === "string") return [piece]
        const expression = piece.childForFieldName("expression")
        return expression === null || follow === 0
          ? [null]
          : textPieces(expression, file, follow - 1)
      })
    }
    case "concatenated_string":
      return writtenChildren(value).flatMap((part) => textPieces(part, file, follow))
    case "binary_operator": {
      const left = value.childForFieldName("left")
      const right = value.childForFieldName("right")
      const adds = value.childForFieldName("operator")?.type === "+"
      return adds && left !== null && right !== null && follow > 0
        ? [...textPieces(left, file, follow - 1), ...textPieces(right, file, follow - 1)]
        : [null]
    }
    case "identifier": {
      const held = follow === 0 ? null : heldBy(value.text, file)
      return held === null ? [null] : textPieces(held.value, held.file, follow - 1)
    }
    default:
      return [null]
  }
}

/** The text a value holds whole, or null. */
export function wholeText(node: Node, file: PythonFile): string | null {
  const pieces = textPieces(node, file)
  return pieces.every((piece) => piece !== null) ? pieces.join("") : null
}

/** The entries of a list, a tuple or a set written in place, or held by a name the file assigns. */
export function entriesOf(node: Node, file: PythonFile): readonly Node[] | null {
  const value = throughParentheses(node)
  const held = value.type === "identifier" ? file.assigned.get(value.text) : value
  if (held === undefined || !COLLECTIONS.has(held.type)) return null
  const entries = writtenChildren(held)
  return entries.some((entry) => entry.type === "list_splat")
    ? null
    : entries.map((entry) => throughParentheses(entry))
}

const COLLECTIONS: ReadonlySet<string> = new Set(["list", "tuple", "set", "expression_list"])
