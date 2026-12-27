import { parentOf, throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type {
  ExtKind,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { decoratorNodesOf, dottedName } from "./ast"
import {
  asPythonNode,
  assignedIn,
  classNamed,
  type Declared,
  definedIn,
  importedName,
  type PythonFile,
  pythonFileOf,
} from "./reading"
import { type Ahead, joinAhead } from "./registrations"

/** A class and the workspace's classes it inherits from, as far as its file and those it imports say. */
export interface Lineage {
  /** The class itself, then its bases, each before those it inherits from. */
  readonly classes: readonly Declared[]
  /**
   * What they inherit from one of `packages`, nearest first, by the name that exports it. A base
   * another module of the workspace writes counts by its name, that module's imports being unread.
   */
  inheritedFrom(packages: ReadonlySet<string>): readonly string[]
  /** What the class or the nearest of its bases assigns a name, and the file that says so. */
  attribute(name: string): Declared | null
  /** The method the class or the nearest of its bases defines, and the file it is in. */
  method(name: string): Declared | null
}

const BASES_FOLLOWED = 16

/** `definition` with its bases, each read once. */
export function lineageOf(definition: Node, file: PythonFile): Lineage {
  const classes: Declared[] = []
  const inherited: { readonly name: string; readonly from: string | null }[] = []
  const unread: Declared[] = [{ value: definition, file }]
  for (let next = unread.shift(); next !== undefined; next = unread.shift()) {
    const { value, file: writtenIn } = next
    if (classes.some((known) => known.value.id === value.id && known.file === writtenIn)) continue
    classes.push(next)
    if (classes.length > BASES_FOLLOWED) break
    for (const base of baseNames(value)) {
      const declared = classNamed(base, writtenIn)
      if (declared !== null) unread.push(declared)
      else {
        const imported = importedName(writtenIn.imports, base)
        const [from = null] = writtenIn === file ? (imported ?? "").split(".") : []
        inherited.push({ name: lastSegment(imported ?? base), from })
      }
    }
  }
  const attributes = classes.map(({ value, file: writtenIn }) => {
    const body = value.childForFieldName("body")
    return {
      file: writtenIn,
      assigned: body === null ? NOTHING_ASSIGNED : assignedIn(body),
      methods: body === null ? NOTHING_ASSIGNED : definedIn(body, "function_definition"),
    }
  })
  type Defined = (typeof attributes)[number]
  const nearest = (among: (of: Defined) => ReadonlyMap<string, Node>, name: string) => {
    for (const each of attributes) {
      const value = among(each).get(name)
      if (value !== undefined) return { value, file: each.file }
    }
    return null
  }
  return {
    classes,
    inheritedFrom: (packages) =>
      inherited.flatMap(({ name, from }) => (from === null || packages.has(from) ? [name] : [])),
    attribute: (name) => nearest(({ assigned }) => assigned, name),
    method: (name) => nearest(({ methods }) => methods, name),
  }
}

const lastSegment = (name: string): string => name.slice(name.lastIndexOf(".") + 1)

const NOTHING_ASSIGNED: ReadonlyMap<string, Node> = new Map()

/** The bases a class lists, a generic one by its name alone. */
function baseNames(definition: Node): string[] {
  const listed = definition.childForFieldName("superclasses")
  return (listed === null ? [] : writtenChildren(listed)).flatMap((base) => {
    const written = throughParentheses(base)
    const generic = written.type === "subscript" ? written.childForFieldName("value") : written
    return (generic === null ? null : dottedName(generic)) ?? []
  })
}

/** One method and the path, under the class's own, that a method of a class view answers. */
export interface ServedAt {
  readonly method: string
  readonly path: string
}

/** What a class whose instances answer requests serves wherever a route names it. */
export interface ClassView {
  /** What the framework calls such a class, which ends its `extKind`. */
  readonly role: string
  /** What says so. */
  readonly evidence: string
  /** What a method the class writes answers; empty for one that answers nothing by itself. */
  serves(method: string, definition: Node): readonly ServedAt[]
  /** What the framework's own bases answer, by the method the workspace would override. */
  readonly provided: ReadonlyMap<string, readonly ServedAt[]>
  /** What runs ahead of a method, `definition` being null for one of the framework's own bases. */
  aheadOf(method: string, definition: Node | null): Ahead
}

export interface ClassViewFramework {
  readonly prefix: string
  /** What a class is to the framework; null for one it does not know. */
  viewOf(lineage: Lineage): ClassView | null
}

type Classify = (
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
) => SymbolClassification | null

interface ReadView {
  readonly view: ClassView
  readonly lineage: Lineage
}

/** Reads a class, or a method of one, as `framework` answers requests with it. */
export function classViewClassifier(framework: ClassViewFramework): Classify {
  const known = new WeakMap<PythonFile, Map<number, ReadView | null>>()
  const read = (definition: Node, file: PythonFile): ReadView | null => {
    const inFile = known.get(file) ?? new Map<number, ReadView | null>()
    known.set(file, inFile)
    let found = inFile.get(definition.id)
    if (found === undefined) {
      const lineage = lineageOf(definition, file)
      const view = framework.viewOf(lineage)
      found = view === null ? null : { view, lineage }
      inFile.set(definition.id, found)
    }
    return found
  }
  return (symbol, ctx) => {
    if (symbol.kind !== "class" && symbol.kind !== "method") return null
    const node = asPythonNode(symbol.fullNode)
    if (node === null) return null
    const file = pythonFileOf(ctx, node)
    if (node.type === "class_definition") {
      const found = read(node, file)
      return found === null ? null : classSymbol(found, framework)
    }
    if (node.type !== "function_definition") return null
    const owner = classHolding(node)
    const found = owner === null ? null : read(owner, file)
    return found === null ? null : methodSymbol(node, found.view, framework)
  }
}

/** The class whose body a method is written in. */
function classHolding(method: Node): Node | null {
  const above = parentOf(method)
  const body = above?.type === "decorated_definition" ? parentOf(above) : above
  const holder = body?.type === "block" ? parentOf(body) : null
  return holder?.type === "class_definition" ? holder : null
}

function classSymbol(
  { view, lineage }: ReadView,
  { prefix }: ClassViewFramework,
): SymbolClassification {
  const provided = [...view.provided].filter(([method]) => lineage.method(method) === null)
  const ahead = joinAhead(provided.map(([method]) => view.aheadOf(method, null)))
  return {
    ...classified(`${prefix}:${view.role}`, view.evidence, eachOnce(ahead)),
    routes: [
      // A class answers only where a route names it.
      { kind: "scope", protocol: "http", at: [] },
      ...provided.flatMap(([, served]) =>
        served.map((each): RouteDeclaration => ({ kind: "endpoint", protocol: "http", ...each })),
      ),
    ],
  }
}

/** What runs ahead of every method a base answers, which most classes say of all alike. */
function eachOnce({ names, calls }: Ahead): Ahead {
  return {
    names: [...new Set(names)],
    calls: [...new Map(calls.map((call) => [`${call.line} ${call.target}`, call])).values()],
  }
}

function methodSymbol(
  definition: Node,
  view: ClassView,
  { prefix }: ClassViewFramework,
): SymbolClassification | null {
  const name = definition.childForFieldName("name")?.text ?? ""
  const served = view.serves(name, definition)
  if (served.length === 0) return null
  return {
    ...classified(`${prefix}:${view.role}-method`, name, view.aheadOf(name, definition)),
    routes: served.map(
      (each): RouteDeclaration => ({ kind: "endpoint", protocol: "http", member: true, ...each }),
    ),
  }
}

/** What each decorator written above a definition applies, outermost first. */
export function decoratorsAbove(definition: Node): Node[] {
  const statement = parentOf(definition)
  return (statement === null ? [] : decoratorNodesOf(statement)).flatMap((decorator) =>
    writtenChildren(decorator).slice(0, 1).map(throughParentheses),
  )
}

function classified(extKind: string, evidence: string, ahead: Ahead): SymbolClassification {
  return {
    extKind: extKind as ExtKind,
    derivedBy: `${extKind}:${evidence}`,
    confidence: "high",
    ...(ahead.names.length === 0 ? {} : { middleware: ahead.names }),
    ...(ahead.calls.length === 0 ? {} : { calls: ahead.calls }),
  }
}
