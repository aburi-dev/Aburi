import { readStaticString, type SyntaxNode, writtenChildren } from "@aburi/core"
import { normalizeAppPath, withoutExtension } from "./app-directory"
import {
  ALWAYS_IGNORED,
  FILE_ROUTE_EXTENSIONS,
  type FileRouteDirectory,
  globPattern,
} from "./flat-routes"
import {
  argumentsOf,
  isAbsent,
  objectEntries,
  staticString,
  topLevelValue,
  writtenValue,
} from "./syntax"

/** A route the config names a module for: its URL path, null where the config computes it. */
export interface ConfigRoute {
  readonly path: string | null
  readonly index: boolean
  readonly pathless: boolean
}

/** What the route config says about which modules are routes. */
export interface RouteTable {
  /** Each module the config names, relative to the app directory and without its extension. */
  readonly modules: ReadonlyMap<string, readonly ConfigRoute[]>
  /** The directories whose modules are routes by the file conventions. */
  readonly fileRoutes: readonly FileRouteDirectory[]
  /** False where the config holds what the plugin cannot read, which may make more modules routes. */
  readonly complete: boolean
}

/** Remix's default, and React Router's where the app has no route config. */
export const FILE_ROUTES_ONLY: RouteTable = {
  modules: new Map(),
  fileRoutes: [{ directory: "routes", ignored: ignoredPatterns([]) ?? [] }],
  complete: true,
}

export const UNREAD_TABLE: RouteTable = { modules: new Map(), fileRoutes: [], complete: false }

type Helper = "route" | "index" | "layout" | "prefix" | "flatRoutes"

const HELPER_MODULES: ReadonlyMap<string, readonly Helper[]> = new Map([
  ["@react-router/dev/routes", ["route", "index", "layout", "prefix"]],
  ["@remix-run/route-config", ["route", "index", "layout", "prefix"]],
  ["@react-router/fs-routes", ["flatRoutes"]],
  ["@remix-run/fs-routes", ["flatRoutes"]],
])

/** The helpers the config imports, by the names it binds them to. */
interface Helpers {
  readonly named: ReadonlyMap<string, Helper>
  /** A namespace import of a helper module, by the name it binds. */
  readonly namespaces: ReadonlyMap<string, readonly Helper[]>
}

/** A route entry as the config writes it, before its path is joined to its parent's. */
interface WrittenRoute {
  /** Relative to the app directory and without its extension; null where the config computes it. */
  readonly file: string | null
  /** `undefined` where none is written; null where the config computes it. */
  readonly path: string | null | undefined
  readonly index: boolean
  readonly children: readonly WrittenRoute[]
}

interface Read<T> {
  readonly value: T
  readonly complete: boolean
}

/** The table the default export of the route config at `program` describes. */
export function readRouteTable(program: SyntaxNode): RouteTable {
  const helpers = helpersOf(program)
  const exported = defaultExportOf(program)
  if (exported === null) return UNREAD_TABLE
  const reader = new ConfigReader(program, helpers)
  const read = reader.entries(exported)
  const modules = new Map<string, ConfigRoute[]>()
  for (const route of read.value) addRoutes(route, "", modules)
  return {
    modules,
    fileRoutes: reader.fileRoutes,
    complete: read.complete && reader.complete,
  }
}

function helpersOf(program: SyntaxNode): Helpers {
  const named = new Map<string, Helper>()
  const namespaces = new Map<string, readonly Helper[]>()
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "import_statement") continue
    const source = statement.childForFieldName("source")
    const provided =
      source === null ? undefined : HELPER_MODULES.get(readStaticString(source) ?? "")
    if (provided === undefined) continue
    const clause = writtenChildren(statement).find((child) => child.type === "import_clause")
    for (const binding of clause === undefined ? [] : writtenChildren(clause)) {
      if (binding.type === "namespace_import") {
        const [local] = writtenChildren(binding)
        if (local !== undefined) namespaces.set(local.text, provided)
      }
      if (binding.type !== "named_imports") continue
      for (const specifier of writtenChildren(binding)) {
        const imported = specifier.childForFieldName("name")?.text
        const local = specifier.childForFieldName("alias")?.text ?? imported
        const helper = provided.find((name) => name === imported)
        if (local !== undefined && helper !== undefined) named.set(local, helper)
      }
    }
  }
  return { named, namespaces }
}

/** The value `export default` writes, followed through a top-level binding it names. */
function defaultExportOf(program: SyntaxNode): SyntaxNode | null {
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "export_statement") continue
    if (!statement.children.some((child) => child?.type === "default")) continue
    const value = statement.childForFieldName("value")
    if (value === null) return null
    const read = writtenValue(value)
    return read.type === "identifier" ? topLevelValue(program, read.text) : read
  }
  return null
}

class ConfigReader {
  readonly #program: SyntaxNode
  readonly #helpers: Helpers
  readonly fileRoutes: FileRouteDirectory[] = []
  complete = true

  constructor(program: SyntaxNode, helpers: Helpers) {
    this.#program = program
    this.#helpers = helpers
  }

  /** The routes an array, a `flatRoutes()` call or a name bound to either gives. */
  entries(node: SyntaxNode): Read<WrittenRoute[]> {
    const value = this.#followed(node)
    if (value.type === "array") return this.#array(value)
    if (value.type === "call_expression" && this.#helperOf(value) === "flatRoutes") {
      return { value: [], complete: this.#flatRoutes(value) }
    }
    if (value.type === "call_expression" && this.#helperOf(value) === "prefix") {
      return this.#prefix(value)
    }
    return UNREAD
  }

  #array(array: SyntaxNode): Read<WrittenRoute[]> {
    const routes: WrittenRoute[] = []
    let complete = true
    for (const element of writtenChildren(array)) {
      const read = element.type === "spread_element" ? this.#spread(element) : this.#entry(element)
      routes.push(...read.value)
      complete &&= read.complete
    }
    return { value: routes, complete }
  }

  #spread(element: SyntaxNode): Read<WrittenRoute[]> {
    const [spread] = writtenChildren(element)
    return spread === undefined ? UNREAD : this.entries(spread)
  }

  /** One route entry: a helper call or an object literal. */
  #entry(node: SyntaxNode): Read<WrittenRoute[]> {
    const value = writtenValue(node)
    if (value.type === "object") return this.#objectRoute(value)
    if (value.type !== "call_expression") return UNREAD
    const helper = this.#helperOf(value)
    const args = argumentsOf(value)
    if (helper === "index") {
      const [file] = args
      return single({ file: filePath(file), path: undefined, index: true, children: [] })
    }
    if (helper === "route") {
      const [path, file, optionsOrChildren, children] = args
      return this.#withChildren(
        { file: filePath(file), path: writtenPath(path), index: false },
        isOptions(optionsOrChildren) ? children : optionsOrChildren,
      )
    }
    if (helper === "layout") {
      const [file, optionsOrChildren, children] = args
      return this.#withChildren(
        { file: filePath(file), path: undefined, index: false },
        isOptions(optionsOrChildren) ? children : optionsOrChildren,
      )
    }
    return UNREAD
  }

  #withChildren(
    route: Omit<WrittenRoute, "children">,
    children: SyntaxNode | undefined,
  ): Read<WrittenRoute[]> {
    const read = children === undefined ? EMPTY : this.entries(children)
    return single({ ...route, children: read.value }, read.complete)
  }

  #objectRoute(object: SyntaxNode): Read<WrittenRoute[]> {
    const read = objectEntries(object)
    if (read === null) return UNREAD
    const { entries } = read
    const path = entries.get("path")
    const index = entries.get("index")
    const nested = this.#withChildren(
      {
        file: filePath(entries.get("file")),
        path: path === undefined ? undefined : writtenPath(path),
        index: index !== undefined && writtenValue(index).type === "true",
      },
      entries.get("children"),
    )
    return { value: nested.value, complete: nested.complete && read.complete }
  }

  /** `prefix(path, routes)`, as React Router applies it to each route it is handed. */
  #prefix(call: SyntaxNode): Read<WrittenRoute[]> {
    const [path, routes] = argumentsOf(call)
    const prefixPath = path === undefined ? null : staticString(path)
    const read = routes === undefined ? EMPTY : this.entries(routes)
    return {
      value: read.value.map((route) => prefixed(prefixPath, route)),
      complete: read.complete,
    }
  }

  /** Records the directory `flatRoutes(options)` reads, and whether its options could be read. */
  #flatRoutes(call: SyntaxNode): boolean {
    const [options] = argumentsOf(call)
    const read =
      options === undefined ? { entries: new Map(), complete: true } : objectEntries(options)
    if (read === null) return false
    const directoryNode = read.entries.get("rootDirectory")
    const written = directoryNode === undefined ? "routes" : staticString(directoryNode)
    const directory = written === null ? null : normalizeAppPath(written)
    const globs = this.#strings(read.entries.get("ignoredRouteFiles"))
    const ignored = globs === null ? null : ignoredPatterns(globs)
    if (directory === null || directory === "") return false
    this.fileRoutes.push({ directory, ignored: ignored ?? ignoredPatterns([]) ?? [] })
    return read.complete && ignored !== null
  }

  #strings(node: SyntaxNode | undefined): string[] | null {
    if (node === undefined) return []
    const array = writtenValue(node)
    if (array.type !== "array") return null
    const strings: string[] = []
    for (const element of writtenChildren(array)) {
      const value = staticString(element)
      if (value === null) return null
      strings.push(value)
    }
    return strings
  }

  #helperOf(call: SyntaxNode): Helper | null {
    const callee = call.childForFieldName("function")
    if (callee === null) return null
    if (callee.type === "identifier") return this.#helpers.named.get(callee.text) ?? null
    if (callee.type !== "member_expression") return null
    const object = callee.childForFieldName("object")
    const property = callee.childForFieldName("property")?.text
    const provided = object === null ? undefined : this.#helpers.namespaces.get(object.text)
    return provided?.find((helper) => helper === property) ?? null
  }

  /** A name the config binds at its top level, followed to its value. */
  #followed(node: SyntaxNode): SyntaxNode {
    const value = writtenValue(node)
    if (value.type !== "identifier") return value
    const bound = topLevelValue(this.#program, value.text)
    if (bound === null) this.complete = false
    return bound === null ? value : writtenValue(bound)
  }
}

const EMPTY: Read<WrittenRoute[]> = { value: [], complete: true }

/** What the plugin cannot read: routes it may not see. */
const UNREAD: Read<WrittenRoute[]> = { value: [], complete: false }

/** A route a computed file leaves unnamed, so another module may be the route. */
function single(route: WrittenRoute, complete = true): Read<WrittenRoute[]> {
  return { value: [route], complete: complete && route.file !== null }
}

function isOptions(node: SyntaxNode | undefined): boolean {
  return node !== undefined && writtenValue(node).type === "object"
}

function filePath(node: SyntaxNode | undefined): string | null {
  const written = node === undefined ? null : staticString(node)
  const path = written === null ? null : normalizeAppPath(written)
  return path === null ? null : withoutExtension(path, FILE_ROUTE_EXTENSIONS)
}

function writtenPath(node: SyntaxNode | undefined): string | null | undefined {
  if (node === undefined || isAbsent(node)) return undefined
  return staticString(node)
}

/** React Router's `prefix` for one route; a prefix the config computes leaves the path unknown. */
function prefixed(prefix: string | null, route: WrittenRoute): WrittenRoute {
  if (route.index || typeof route.path === "string") {
    if (prefix === null) return { ...route, path: null }
    return { ...route, path: route.path ? joinRoutePaths(prefix, route.path) : prefix }
  }
  if (route.path === null) return route
  return { ...route, children: route.children.map((child) => prefixed(prefix, child)) }
}

function joinRoutePaths(first: string, second: string): string {
  return `${first.replace(/\/+$/, "")}/${second.replace(/^\/+/, "")}`
}

/** Adds each module the route names, with the full path each route is at, under `parent`'s. */
function addRoutes(
  route: WrittenRoute,
  parent: string | null,
  modules: Map<string, ConfigRoute[]>,
): void {
  const path =
    route.path === undefined
      ? parent
      : route.path === null || parent === null
        ? null
        : route.path.startsWith("/")
          ? segmentsOf(route.path)
          : segmentsOf(`${parent}/${route.path}`)
  if (route.file !== null) {
    const routes = modules.get(route.file) ?? []
    routes.push({
      path: path === null ? null : `/${path}`,
      index: route.index,
      pathless: route.path === undefined && !route.index,
    })
    modules.set(route.file, routes)
  }
  for (const child of route.children) addRoutes(child, path, modules)
}

function segmentsOf(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .join("/")
}

/** `ignoredRouteFiles` with the dotfiles React Router always ignores; null for a glob it cannot read. */
export function ignoredPatterns(globs: readonly string[]): RegExp[] | null {
  const patterns: RegExp[] = []
  for (const glob of [...ALWAYS_IGNORED, ...globs]) {
    const pattern = globPattern(glob)
    if (pattern === null) return null
    patterns.push(pattern)
  }
  return patterns
}
