import { throughParentheses, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { dottedName } from "./ast"
import {
  assignedIn,
  classNamed,
  type Declared,
  definedIn,
  importedName,
  type PythonFile,
} from "./reading"

/** A class and the workspace's classes it inherits from, as far as its file and those it imports say. */
export interface Lineage {
  /** The file the class itself is in. */
  readonly file: PythonFile
  /** The class itself, then its bases, in the order Python looks a member up in them. */
  readonly classes: readonly Declared[]
  /** The name of every method the workspace's classes among them define. */
  readonly methodNames: ReadonlySet<string>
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

/** A class of the workspace, or a base only its name is known of. */
interface Ancestor {
  readonly key: string
  readonly declared: Declared | null
  /** The name the package that exports it gives it. */
  readonly name: string
  /** That package, or null where the file that names it does not say. */
  readonly from: string | null
}

const lineages = new WeakMap<PythonFile, Map<number, Lineage>>()

/** `definition` with its bases, read once. */
export function lineageOf(definition: Node, file: PythonFile): Lineage {
  const inFile = lineages.get(file) ?? new Map<number, Lineage>()
  lineages.set(file, inFile)
  const known = inFile.get(definition.id)
  if (known !== undefined) return known
  const lineage = readLineage(definition, file)
  inFile.set(definition.id, lineage)
  return lineage
}

function readLineage(definition: Node, file: PythonFile): Lineage {
  const ancestors = lookupOrder(definition, file)
  const classes = ancestors.flatMap(({ declared }) => declared ?? [])
  const members = classes.map(({ value, file: writtenIn }) => {
    const body = value.childForFieldName("body")
    return {
      file: writtenIn,
      assigned: body === null ? NOTHING_DEFINED : assignedIn(body),
      methods: body === null ? NOTHING_DEFINED : definedIn(body, "function_definition"),
    }
  })
  type Members = (typeof members)[number]
  const nearest = (among: (of: Members) => ReadonlyMap<string, Node>, name: string) => {
    for (const each of members) {
      const value = among(each).get(name)
      if (value !== undefined) return { value, file: each.file }
    }
    return null
  }
  return {
    file,
    classes,
    methodNames: new Set(members.flatMap(({ methods }) => [...methods.keys()])),
    inheritedFrom: (packages) =>
      ancestors.flatMap(({ declared, name, from }) =>
        declared === null && (from === null || packages.has(from)) ? [name] : [],
      ),
    attribute: (name) => nearest(({ assigned }) => assigned, name),
    method: (name) => nearest(({ methods }) => methods, name),
  }
}

const NOTHING_DEFINED: ReadonlyMap<string, Node> = new Map()

const CLASSES_FOLLOWED = 64

/** A class and all it inherits from, in the order Python's `__mro__` lists them. */
function lookupOrder(definition: Node, file: PythonFile): readonly Ancestor[] {
  const read = new Map<string, readonly Ancestor[]>()
  const orderOf = (ancestor: Ancestor): readonly Ancestor[] => {
    const { key, declared } = ancestor
    const known = read.get(key)
    if (known !== undefined) return known
    // What a class inherits through itself is no more of it.
    read.set(key, [ancestor])
    if (declared === null || read.size > CLASSES_FOLLOWED) return [ancestor]
    const bases = basesOf(declared)
    const order = [ancestor, ...merged([...bases.map(orderOf), bases])]
    read.set(key, order)
    return order
  }
  return orderOf(ancestorOf({ value: definition, file }))
}

/**
 * The orders of a class's bases as one: each class ahead of what it inherits from and, of the rest,
 * in the order the bases are listed. Bases Python would refuse to combine are taken as they come.
 */
function merged(orders: readonly (readonly Ancestor[])[]): Ancestor[] {
  const taken: Ancestor[] = []
  let left = orders.filter((order) => order.length > 0)
  while (left.length > 0) {
    const later = new Set(left.flatMap((order) => order.slice(1).map(({ key }) => key)))
    const heads = left.flatMap((order) => order.slice(0, 1))
    const next = heads.find(({ key }) => !later.has(key)) ?? heads[0]
    if (next === undefined) break
    taken.push(next)
    left = left
      .map((order) => order.filter(({ key }) => key !== next.key))
      .filter((order) => order.length > 0)
  }
  return taken
}

function ancestorOf(declared: Declared): Ancestor {
  const { value, file } = declared
  return { key: `${file.path}#${value.id}`, declared, name: "", from: null }
}

/** The bases a class lists. */
function basesOf({ value, file }: Declared): Ancestor[] {
  return baseNames(value).map((base) => {
    const declared = classNamed(base, file, value)
    if (declared !== null) return ancestorOf(declared)
    const exported = importedName(file.imports, base) ?? base
    const [from = null] = file.isCompanion ? [] : exported.split(".")
    return {
      key: exported,
      declared: null,
      name: exported.slice(exported.lastIndexOf(".") + 1),
      from,
    }
  })
}

/** A generic base by its name alone. */
function baseNames(definition: Node): string[] {
  const listed = definition.childForFieldName("superclasses")
  return (listed === null ? [] : writtenChildren(listed)).flatMap((base) => {
    const written = throughParentheses(base)
    const generic = written.type === "subscript" ? written.childForFieldName("value") : written
    return (generic === null ? null : dottedName(generic)) ?? []
  })
}
