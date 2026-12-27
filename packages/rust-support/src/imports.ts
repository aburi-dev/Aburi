import {
  line,
  parentOf,
  Unread,
  walkDescendants,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { Reexport, WrittenImportEdge } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { ITEM_TYPES, identifierName, nameIn, visibilityModifierOf, WILDCARD } from "./ast"
import { CRATES_ROOT, pathSegments, placedPath, ROOT_SEGMENTS } from "./types"

/** One name a `use` binds, or the module a glob reads every name of. */
export interface UseBinding {
  /** The path the `use` names, written from the file's module: a `use` inside an inline module is read from the file. */
  readonly path: readonly string[]
  /** The name the file reads it by; null for a glob, and for `as _`, which binds no name. */
  readonly local: string | null
  readonly glob: boolean
  /** `pub use`, at the top of the file: the module gives the name to those that use it. */
  readonly exported: boolean
  /** Whether the path names a module, as `use a::{self}` does, rather than maybe an item of one. */
  readonly module: boolean
  readonly line: number
  /** The inline modules the `use` is written in, outermost first. */
  readonly modules: readonly string[]
}

export const PATH_SEPARATOR = "::"

export function extractImports(tree: Tree): WrittenImportEdge[] {
  const edges: WrittenImportEdge[] = []
  for (const binding of useBindingsOf(tree.rootNode)) edges.push(...useEdges(binding))
  for (const item of writtenChildren(tree.rootNode)) {
    const edge = item.type === "mod_item" ? moduleFileEdge(item) : externCrateEdge(item)
    if (edge !== null) edges.push(edge)
  }
  edges.push(...pathEdges(tree.rootNode))
  return edges
}

function useEdges(binding: UseBinding): WrittenImportEdge[] {
  const { path, local } = binding
  const source = path.join(PATH_SEPARATOR)
  const at = binding.line
  if (binding.glob) {
    return [
      {
        source,
        symbols: [],
        line: at,
        dynamic: false,
        ...(binding.exported ? { reexportsAll: true as const } : {}),
      },
    ]
  }
  if (local === null) return [{ source, symbols: [], line: at, dynamic: false }]
  // The last segment may name a module or an item of the module before it: the files say which,
  // so the name is read both ways and a call goes the way that reaches a declaration.
  const whole: WrittenImportEdge = {
    source,
    symbols: "*",
    line: at,
    dynamic: false,
    namespaceBinding: local,
    ...(binding.exported ? { reexports: [{ imported: "*", exported: local }] } : {}),
  }
  const item = path.at(-1)
  if (binding.module || path.length < 2 || item === undefined) return [whole]
  const reexports: Reexport[] = [{ imported: item, exported: local }]
  return [
    {
      source: path.slice(0, -1).join(PATH_SEPARATOR),
      symbols: [item === local ? item : `${item} as ${local}`],
      line: at,
      dynamic: false,
      ...(binding.exported ? { reexports } : {}),
    },
    whole,
  ]
}

// `mod a;` reads the module from the file beside it, which the file then calls through as `a`.
function moduleFileEdge(item: Node): WrittenImportEdge | null {
  if (item.childForFieldName("body") !== null) return null
  const name = nameIn(item)
  if (name === undefined) return null
  return {
    source: `self${PATH_SEPARATOR}${name}`,
    symbols: "*",
    line: line(item),
    dynamic: false,
    namespaceBinding: name,
    ...(visibilityModifierOf(item) === null
      ? {}
      : { reexports: [{ imported: "*", exported: name }] }),
  }
}

function externCrateEdge(item: Node): WrittenImportEdge | null {
  if (item.type !== "extern_crate_declaration") return null
  const name = nameIn(item)
  const alias = nameIn(item, "alias") ?? name
  if (name === undefined || alias === undefined || name === "self") return null
  return { source: name, symbols: "*", line: line(item), dynamic: false, namespaceBinding: alias }
}

const BINDINGS_BY_ROOT = new WeakMap<Node, readonly UseBinding[]>()

/** Every name the file's `use` declarations bind, those of its functions and inline modules included. */
export function useBindingsOf(root: Node): readonly UseBinding[] {
  const known = BINDINGS_BY_ROOT.get(root)
  if (known !== undefined) return known
  const bindings: UseBinding[] = []
  for (const node of walkDescendants(root)) {
    if (node.type !== "use_declaration") continue
    const argument = node.childForFieldName("argument")
    if (argument === null) continue
    const modules = inlineModulesAround(node)
    const exported = node.parent?.id === root.id && visibilityModifierOf(node) !== null
    for (const read of readUseTree(argument)) {
      const path = fromFile(read.path, modules)
      // A path into the file itself names what the file declares, which the core finds by name.
      if (path === null) continue
      bindings.push({ ...read, path, exported, line: line(node), modules })
    }
  }
  BINDINGS_BY_ROOT.set(root, bindings)
  return bindings
}

interface ReadUse {
  readonly path: readonly string[]
  readonly local: string | null
  readonly glob: boolean
  readonly module: boolean
}

function readUseTree(argument: Node): ReadUse[] {
  const read: ReadUse[] = []
  const unread = new Unread<UseTree>([{ node: argument, prefix: [] }])
  for (const { node, prefix } of unread) {
    if (node.type === "use_list") {
      unread.add(writtenChildren(node).map((child) => ({ node: child, prefix })))
      continue
    }
    if (node.type === "scoped_use_list") {
      const path = node.childForFieldName("path")
      const segments = path === null ? [] : pathSegments(path)
      const list = node.childForFieldName("list")
      if (segments !== null && list !== null) {
        unread.add([{ node: list, prefix: [...prefix, ...segments] }])
      }
      continue
    }
    read.push(...readUsedPath(node, prefix))
  }
  return read
}

/** A part of a `use`, and the path the lists it is written in start from. */
interface UseTree {
  readonly node: Node
  readonly prefix: readonly string[]
}

function readUsedPath(node: Node, prefix: readonly string[]): ReadUse[] {
  switch (node.type) {
    case "use_as_clause": {
      const path = pathSegments(node.childForFieldName("path"))
      const alias = nameIn(node, "alias")
      if (path === null || alias === undefined) return []
      const local = alias === WILDCARD ? null : alias
      // `use a::b::{self as m}` binds the module `b` itself.
      if (path.length === 1 && path[0] === "self" && prefix.length > 0) {
        return [{ path: prefix, local, glob: false, module: true }]
      }
      return [{ path: [...prefix, ...path], local, glob: false, module: false }]
    }
    case "use_wildcard": {
      const [path] = writtenChildren(node)
      const segments = path === undefined ? [] : pathSegments(path)
      return segments === null
        ? []
        : [{ path: [...prefix, ...segments], local: null, glob: true, module: true }]
    }
    case "self": {
      const local = prefix.at(-1)
      return local === undefined ? [] : [{ path: prefix, local, glob: false, module: true }]
    }
    default: {
      const path = pathSegments(node)
      const local = path?.at(-1)
      if (path === null || local === undefined) return []
      return [{ path: [...prefix, ...path], local, glob: false, module: false }]
    }
  }
}

/** The names of the inline modules a node is written in, outermost first. */
export function inlineModulesAround(node: Node): string[] {
  const names: string[] = []
  for (let at = parentOf(node); at !== null; at = parentOf(at)) {
    if (at.type !== "mod_item") continue
    const name = nameIn(at)
    if (name !== undefined) names.unshift(name)
  }
  return names
}

/**
 * A path written inside inline modules, as the file's own module would write it: `super::x` one
 * module in is the file's `self::x`. Null for a path that stays in the file, from `self` or from
 * enough `super`s, whose names the file declares.
 */
export function fromFile(path: readonly string[], modules: readonly string[]): string[] | null {
  if (modules.length === 0) return [...path]
  const placed = placedPath(path, modules)
  return placed.inFile ? null : [...placed.segments]
}

/**
 * The modules a path names in the file's expressions without a `use`, each read as the namespace
 * `crate::db::query()` calls through: `crate`, then `crate::db`, its binding spelled as the call's
 * target spells it. A path is rooted at the crate, at the parent module, or at a crate's name.
 */
function pathEdges(root: Node): WrittenImportEdge[] {
  const edges = new Map<string, WrittenImportEdge>()
  const bound = namesBoundIn(root)
  for (const node of walkDescendants(root)) {
    if (node.type !== "scoped_identifier" || node.parent?.type === "scoped_identifier") continue
    if (!isExpressionPath(node)) continue
    const path = rootedPath(node) ?? cratePath(node, bound)
    if (path === null) continue
    for (let length = 1; length < path.length; length++) {
      const modulePath = path.slice(0, length)
      const source = modulePath.join(PATH_SEPARATOR)
      if (edges.has(source)) continue
      edges.set(source, {
        source,
        symbols: "*",
        line: line(node),
        dynamic: false,
        namespaceBinding: modulePath.join("."),
      })
    }
  }
  return [...edges.values()]
}

// A path a `use`, a visibility or an attribute writes is read elsewhere, or names no value.
function isExpressionPath(node: Node): boolean {
  for (let at = parentOf(node); at !== null; at = parentOf(at)) {
    if (NOT_EXPRESSIONS.has(at.type)) return false
    if (at.type === "block" || at.type === "source_file") return true
  }
  return true
}

const NOT_EXPRESSIONS: ReadonlySet<string> = new Set([
  "use_declaration",
  "visibility_modifier",
  "attribute_item",
  "inner_attribute_item",
  "token_tree",
])

// Rust 2018 reads a first segment nothing in the file binds as a crate's name, so
// `serde_json::to_string()` needs no `use`, and `::serde_json::to_string()` a crate's whatever the
// file binds. A lower-case first segment is a module's by the naming every crate follows; a
// primitive type's name is none.
function cratePath(node: Node, bound: ReadonlySet<string>): string[] | null {
  const written = pathSegments(node)
  const [head] = written ?? []
  if (written === null || head === undefined) return null
  if (head.startsWith(CRATES_ROOT)) return written
  if (ROOT_SEGMENTS.has(head) || PRIMITIVE_TYPES.has(head) || bound.has(head)) return null
  return /^[\p{Ll}_]/u.test(head) ? written : null
}

const PRIMITIVE_TYPES: ReadonlySet<string> = new Set([
  "bool",
  "char",
  "str",
  "f32",
  "f64",
  "i8",
  "i16",
  "i32",
  "i64",
  "i128",
  "isize",
  "u8",
  "u16",
  "u32",
  "u64",
  "u128",
  "usize",
])

// Every name a module of the file declares or a `use` or an `extern crate` binds, wherever written.
function namesBoundIn(root: Node): Set<string> {
  const names = new Set<string>()
  for (const node of walkDescendants(root)) {
    if (ITEM_TYPES.has(node.type)) {
      const name = nameIn(node)
      if (name !== undefined) names.add(name)
    } else if (node.type === "extern_crate_declaration") {
      const alias = node.childForFieldName("alias") ?? node.childForFieldName("name")
      if (alias !== null) names.add(identifierName(alias))
    } else if (node.type === "use_declaration") {
      const argument = node.childForFieldName("argument")
      for (const read of argument === null ? [] : readUseTree(argument)) {
        if (read.local !== null) names.add(read.local)
      }
    }
  }
  return names
}

/**
 * The path an expression writes from the crate or from a module above the file's, as the file's
 * own module writes it; null for any other path.
 */
export function rootedPath(node: Node): string[] | null {
  const written = pathSegments(node)
  const [head] = written ?? []
  if (written === null || head === undefined || !ROOT_SEGMENTS.has(head)) return null
  if (head === "self") return null
  return fromFile(written, inlineModulesAround(node))
}
