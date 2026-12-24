import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import type { ImportEdge, ModuleLayout } from "@aburi/types"
import {
  dirname,
  isRelativeSpecifier,
  type MappedSpecifier,
  namesWorkspacePackages,
  resolveRelativeSpecifier,
} from "../callgraph-specifier"
import { packageName, type WorkspacePackage } from "../component-manifest"
import { sha256Hex } from "../fingerprint/hash"
import { compareCodeUnit } from "../order"
import { condense, reverseTopoOrder, tarjanSCC } from "../propagate-graph"
import { withoutQuery } from "./component-edges"
import { normalizeLineTerminators } from "./extract-file"
import { isVanishedFile } from "./faults"

export interface ModuleTypesInput {
  /** The text of each file the scan extracted. */
  fileContents: ReadonlyMap<string, { readonly content: string }>
  /** Every file the scan was to read, extracted or not. */
  files: ReadonlySet<string>
  importsByFile: ReadonlyMap<string, readonly ImportEdge[]>
  /** By importing file, then by bare specifier without its query: the paths it is mapped to. */
  specifierPaths: ReadonlyMap<string, ReadonlyMap<string, MappedSpecifier>>
  packages: readonly WorkspacePackage[]
  layoutOf: (file: string) => ModuleLayout
  /** Names what every type can rest on besides the workspace's modules; null where it is not known. */
  surroundings: string | null
}

/**
 * Names the workspace's project files as they read now, however a checkout ends their lines; null
 * where one of them could not be read, as a lock file being written may not be.
 */
export async function projectSurroundings(
  workspaceRoot: string,
  projectFiles: readonly string[],
): Promise<string | null> {
  const hash = createHash("sha256")
  for (const path of projectFiles) {
    hash.update(`${path}\0`)
    try {
      hash.update(normalizeLineTerminators(await readFile(resolve(workspaceRoot, path), "utf8")))
    } catch (error) {
      if (!isVanishedFile(error)) return null
    }
    hash.update("\0")
  }
  return hash.digest("hex")
}

/**
 * Names, for a module, the text its types can rest on: its own, that of every workspace module its
 * imports lead to, and that of the files that declare globals. Null for a module that leads to one
 * the scan could not read or place, whose types may have changed unseen, and for one of a language
 * whose imports lead elsewhere than an ECMAScript module's.
 */
export function moduleTypes(input: ModuleTypesInput): (file: string) => string | null {
  let named: ((file: string) => string | null) | null = null
  return (file) => {
    named ??= nameModuleTypes(input)
    return named(file)
  }
}

function nameModuleTypes(input: ModuleTypesInput): (file: string) => string | null {
  const imports = importGraph(input)
  const nodes = [...imports.keys()]
  const { sccs, sccOfNode } = tarjanSCC(nodes, imports)
  const condensed = condense(sccs, sccOfNode, imports)
  const digests: (string | null)[] = condensed.map(() => null)
  for (const at of reverseTopoOrder(condensed)) {
    const { members = [], outSccs = [] } = condensed[at] ?? {}
    digests[at] = digestOf([
      ...members.map((node) => (isPackage(node) ? node : textOf(node, input))),
      ...outSccs.map((next) => digests[next] ?? null),
    ])
  }
  const typesOf = (file: string): string | null => digests[sccOfNode.get(file) ?? -1] ?? null
  const globals = digestOf(
    nodes
      .filter((node) => declaresGlobals(node, input.fileContents.get(node)?.content))
      .sort(compareCodeUnit)
      .map(typesOf),
  )
  return (file) =>
    namesWorkspacePackages(input.layoutOf(file))
      ? digestOf([input.surroundings, globals, typesOf(file)])
      : null
}

function digestOf(parts: readonly (string | null)[]): string | null {
  return parts.includes(null) ? null : sha256Hex(JSON.stringify(parts))
}

function textOf(file: string, { fileContents }: ModuleTypesInput): string | null {
  const read = fileContents.get(file)
  return read === undefined ? null : `${file}\0${sha256Hex(read.content)}`
}

type ImportGraph = Map<string, { readonly to: string }[]>

/** Each file with what it imports; a workspace package is a node of its own, leading to all its files. */
function importGraph(input: ModuleTypesInput): ImportGraph {
  const { files: knownFiles, importsByFile, specifierPaths, layoutOf } = input
  const roots = new Map<string, string[]>()
  for (const { name, root } of input.packages) {
    const named = roots.get(name)
    if (named === undefined) roots.set(name, [root])
    else named.push(root)
  }
  const graph: ImportGraph = new Map()
  for (const [file, edges] of importsByFile) {
    const layout = layoutOf(file)
    const probe = (fromDirectory: string, specifier: string): string[] => {
      const found = resolveRelativeSpecifier({ fromDirectory, specifier, layout, knownFiles })
      return found === null ? [] : [found]
    }
    const leadsTo = new Set<string>()
    for (const { source } of edges) {
      const specifier = withoutQuery(source)
      if (isRelativeSpecifier(specifier)) {
        for (const found of probe(dirname(file), specifier)) leadsTo.add(found)
        continue
      }
      const name = packageName(specifier)
      if (name !== null && roots.has(name) && namesWorkspacePackages(layout)) {
        leadsTo.add(`${PACKAGE}${name}`)
      }
      const mapped = specifierPaths.get(file)?.get(specifier)
      const found = [...(mapped?.paths ?? []), ...(mapped?.guessed ?? [])].flatMap((path) =>
        probe("", path),
      )
      for (const path of found) leadsTo.add(path)
      if (found.length === 0 && specifier.startsWith(SUBPATH_IMPORT)) leadsTo.add(UNPLACED)
    }
    graph.set(
      file,
      [...leadsTo].map((to) => ({ to })),
    )
  }
  for (const [name, directories] of roots) {
    const files = [...knownFiles].filter((file) =>
      directories.some((root) => root === "." || file.startsWith(`${root}/`)),
    )
    graph.set(
      `${PACKAGE}${name}`,
      files.map((to) => ({ to })),
    )
  }
  return graph
}

// What the importing package's own `package.json` maps to a file, which no path mapping names.
const SUBPATH_IMPORT = "#"

// A NUL opens no path, so neither is taken for a file of its name.
const PACKAGE = "\0package "
/** A module no path is known for: it has no text, so what leads to it has types not known. */
const UNPLACED = "\0unplaced"

const isPackage = (node: string): boolean => node.startsWith(PACKAGE)

const DECLARATION_FILE = /\.d(?:\.[^./]+)?\.[cm]?ts$/
const SCRIPT_FILE = /\.[cm]?[jt]sx?$/
const JAVASCRIPT_FILE = /\.[cm]?jsx?$/
const GLOBAL_DECLARATION = /\bdeclare\s+(?:global|module)\b/
const MODULE_SYNTAX = /^\s*(?:import|export)\b/m
const COMMONJS_SYNTAX = /\brequire\s*\(|\bexports\b/

/**
 * Whether a file can declare what another uses without importing it: a declaration file, one that
 * adds to the global scope or to another module, or a script, which TypeScript takes any file for
 * that is written as no module.
 */
function declaresGlobals(file: string, content: string | undefined): boolean {
  if (DECLARATION_FILE.test(file)) return true
  if (content === undefined || !SCRIPT_FILE.test(file)) return false
  if (GLOBAL_DECLARATION.test(content)) return true
  if (MODULE_SYNTAX.test(content)) return false
  return !(JAVASCRIPT_FILE.test(file) && COMMONJS_SYNTAX.test(content))
}
